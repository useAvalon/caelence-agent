import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { MainModelProvider } from "./events.ts";
import { defaultSummarizer, ROLLING_SUMMARIZER_PROMPT } from "./run-turn.ts";
import {
	compactionSummaries,
	createFileSessionStore,
	createMemorySessionStore,
	estimateTokens,
	latestCompactionCover,
	liveContextTokens,
	normalizeSessionTitle,
	replaceUserTurn,
	type Session,
	type SessionMessage,
	SUMMARY_INPUT_CHARS,
	type SummarizerFn,
	sessionToProviderMessages,
	sessionTranscript,
	titleFromUserMessage,
} from "./session.ts";

describe("session store", () => {
	test("titles collapse whitespace", () => {
		expect(titleFromUserMessage("  hello   world  ")).toBe("hello world");
		expect(titleFromUserMessage("x".repeat(80)).endsWith("…")).toBe(true);
		expect(normalizeSessionTitle("   ")).toBe("");
		expect(normalizeSessionTitle("  billing  copy  ")).toBe("billing copy");
	});

	test("append-only file store", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-ses-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			expect(session.messages[0]?.kind).toBe("system");
			session = await store.append(session, { kind: "turn", role: "user", content: "hi" });
			session = await store.append(session, { kind: "turn", role: "assistant", content: "hello" });
			const loaded = await store.get(session.id);
			expect(loaded?.messages.length).toBe(3);
			const list = await store.list();
			expect(list[0]?.id).toBe(session.id);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("transcript keeps tool calls between turns", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-transcript-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, { kind: "turn", role: "user", content: "list pages" });
			session = await store.append(session, {
				kind: "thought",
				text: "I should look this up.",
			});
			session = await store.append(session, {
				kind: "tool",
				name: "notion__notion_fetch",
				callId: "call-1",
				status: "ok",
				preview: '{"id":"abc"}',
			});
			session = await store.append(session, { kind: "turn", role: "assistant", content: "done" });
			expect(sessionTranscript(session).map((line) => line.kind)).toEqual([
				"user",
				"thought",
				"tool",
				"assistant",
			]);
			expect(sessionToProviderMessages(session).map((line) => line.role)).toEqual([
				"user",
				"assistant",
			]);
			expect(sessionToProviderMessages(session).some((line) => line.content.includes("abc"))).toBe(
				false,
			);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("tool payloads do not count toward live model context", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-tool-ctx-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, { kind: "turn", role: "user", content: "hi" });
			session = await store.append(session, {
				kind: "tool",
				name: "read_file",
				callId: "c1",
				status: "ok",
				preview: "big.ts",
				output: "x".repeat(20_000),
			});
			session = await store.append(session, { kind: "turn", role: "assistant", content: "ok" });
			expect(liveContextTokens(session)).toBeLessThan(400);
			expect(sessionToProviderMessages(session)).toEqual([
				{ role: "user", content: "hi" },
				{ role: "assistant", content: "ok" },
			]);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("compaction inserts a non-overlapping checkpoint", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-cmp-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, {
				kind: "turn",
				role: "user",
				content: "a".repeat(400),
			});
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "b".repeat(400),
			});
			expect(estimateTokens(session.messages)).toBeGreaterThan(10);
			session = await store.maybeCompact(session, 20, async () => "summary of earlier turns");
			const last = session.messages[session.messages.length - 1];
			expect(last?.kind).toBe("compaction_checkpoint");
			if (last?.kind === "compaction_checkpoint") {
				expect(last.coversFromSeq).toBe(0);
				expect(last.summary).toBe("summary of earlier turns");
			}
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("provider messages omit turns already covered by a checkpoint", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-cover-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, { kind: "turn", role: "user", content: "old" });
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "old reply",
			});
			session = await store.maybeCompact(session, 1, async () => "earlier work");
			session = await store.append(session, { kind: "turn", role: "user", content: "new" });
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "new reply",
			});
			expect(latestCompactionCover(session)).toBe(2);
			expect(sessionToProviderMessages(session)).toEqual([
				{ role: "user", content: "new" },
				{ role: "assistant", content: "new reply" },
			]);
			expect(liveContextTokens(session)).toBeLessThan(estimateTokens(session.messages));
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("auto-compact does not fire again until live context grows", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-live-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, {
				kind: "turn",
				role: "user",
				content: "a".repeat(400),
			});
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "b".repeat(400),
			});
			session = await store.maybeCompact(session, 20, async () => "summary of earlier turns");
			const after = session.messages.length;
			session = await store.maybeCompact(session, 20, async () => {
				throw new Error("should not summarize again");
			});
			expect(session.messages.length).toBe(after);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("replaceUserTurn drops later turns and checkpoints", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-edit-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			session = await store.append(session, { kind: "turn", role: "user", content: "first" });
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "reply one",
			});
			session = await store.append(session, { kind: "turn", role: "user", content: "second" });
			session = await store.append(session, {
				kind: "turn",
				role: "assistant",
				content: "reply two",
			});
			session = await store.save(replaceUserTurn(session, 0, "first edited"));
			expect(sessionToProviderMessages(session)).toEqual([
				{ role: "user", content: "first edited" },
			]);
			expect(session.title).toBe("first edited");
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});

	test("renames and deletes a chat", async () => {
		const cwd = await mkdtemp(join(tmpdir(), "harness-ses-edit-"));
		try {
			const store = createFileSessionStore(cwd);
			let session = await store.create("system");
			const updatedAt = session.updatedAt;
			session = await store.setTitle(session, "Billing copy");
			expect(session.title).toBe("Billing copy");
			expect(session.updatedAt).toBe(updatedAt);
			expect((await store.get(session.id))?.title).toBe("Billing copy");
			expect(await store.remove(session.id)).toBe(true);
			expect(await store.get(session.id)).toBeUndefined();
			expect(await store.list()).toEqual([]);
			expect(await store.remove(session.id)).toBe(false);
		} finally {
			await rm(cwd, { recursive: true, force: true });
		}
	});
});

describe("rolling compaction summaries", () => {
	const checkpoint = (summary: string, to: number, rolling?: boolean): SessionMessage => ({
		kind: "compaction_checkpoint",
		summary,
		coversFromSeq: 0,
		coversToSeq: to,
		...(rolling ? { rolling: true } : {}),
	});
	const session = (messages: SessionMessage[]): Session => ({
		id: "s",
		title: "t",
		createdAt: "",
		updatedAt: "",
		messages,
	});

	test("without a rolling checkpoint every summary is kept, as before", () => {
		expect(compactionSummaries(session([checkpoint("a", 1), checkpoint("b", 3)]))).toEqual([
			"a",
			"b",
		]);
	});

	test("a rolling checkpoint replaces every summary before it", () => {
		const s = session([checkpoint("a", 1), checkpoint("b", 3, true), checkpoint("c", 5)]);
		expect(compactionSummaries(s)).toEqual(["b", "c"]);
		expect(
			compactionSummaries(session([checkpoint("a", 1, true), checkpoint("ab", 3, true)])),
		).toEqual(["ab"]);
	});

	test("the store folds the summary so far into the next one and marks it rolling", async () => {
		const store = createMemorySessionStore();
		let s = await store.create("system");
		const seen: Array<string | undefined> = [];
		const summarize: SummarizerFn = async (input) => {
			seen.push(input.previousSummary);
			return `summary ${seen.length}`;
		};
		summarize.foldsPreviousSummary = true;
		for (const round of [1, 2]) {
			s = await store.append(s, {
				kind: "turn",
				role: "user",
				content: `${round} ${"a".repeat(400)}`,
			});
			s = await store.append(s, { kind: "turn", role: "assistant", content: "b".repeat(400) });
			s = await store.maybeCompact(s, 20, summarize);
		}
		expect(seen).toEqual([undefined, "summary 1"]);
		const checkpoints = s.messages.filter((m) => m.kind === "compaction_checkpoint");
		expect(checkpoints.every((m) => m.kind === "compaction_checkpoint" && m.rolling)).toBe(true);
		expect(compactionSummaries(s)).toEqual(["summary 2"]);
	});

	test("a summarizer that does not fold the summary so far keeps the summaries before it", async () => {
		const store = createMemorySessionStore();
		let s = await store.create("system");
		let n = 0;
		for (const round of [1, 2]) {
			s = await store.append(s, {
				kind: "turn",
				role: "user",
				content: `${round} ${"a".repeat(400)}`,
			});
			s = await store.append(s, { kind: "turn", role: "assistant", content: "b".repeat(400) });
			s = await store.maybeCompact(s, 20, async () => `span ${++n}`);
		}
		const rolling = s.messages.flatMap((m) =>
			m.kind === "compaction_checkpoint" ? [m.rolling === true] : [],
		);
		// The first summary covers everything so far; the second only its own span.
		expect(rolling).toEqual([true, false]);
		expect(compactionSummaries(s)).toEqual(["span 1", "span 2"]);
	});

	test("only what fits the summarizer's input is covered; the rest waits for the next compaction", async () => {
		const store = createMemorySessionStore();
		let s = await store.create("system");
		for (let i = 0; i < 4; i += 1) {
			s = await store.append(s, {
				kind: "turn",
				role: i % 2 ? "assistant" : "user",
				content: `${i}${"x".repeat(SUMMARY_INPUT_CHARS / 3)}`,
			});
		}
		const read: string[][] = [];
		const summarize: SummarizerFn = async ({ messages }) => {
			read.push(messages.map((m) => (m.kind === "turn" ? (String(m.content)[0] ?? "") : m.kind)));
			return `summary ${read.length}`;
		};
		summarize.foldsPreviousSummary = true;
		s = await store.maybeCompact(s, 20, summarize);
		const first = s.messages.find((m) => m.kind === "compaction_checkpoint");
		// The system message and two of the four turns fit; the other two are not marked as read.
		expect(read[0]).toEqual(["system", "0", "1"]);
		expect(first?.kind === "compaction_checkpoint" && first.coversToSeq).toBe(2);
		s = await store.maybeCompact(s, 20, summarize);
		expect(read[1]).toEqual(["2", "3"]);
		expect(compactionSummaries(s)).toEqual(["summary 2"]);
	});

	test("an empty summary fails the compaction and keeps the session as it was", async () => {
		const store = createMemorySessionStore();
		let s = await store.create("system");
		s = await store.append(s, { kind: "turn", role: "user", content: "a".repeat(400) });
		const before = s.messages.length;
		s = await store.maybeCompact(s, 20, async () => "   ");
		expect(s.messages.length).toBe(before);
		const silent = {
			kind: "fake",
			modelId: "fake",
			async *stream() {
				yield { type: "done" };
			},
		} as unknown as MainModelProvider;
		await expect(
			defaultSummarizer(silent)({
				session: s,
				messages: s.messages,
				coversFromSeq: 0,
				coversToSeq: 1,
			}),
		).rejects.toThrow("no text");
	});

	test("the default summarizer rewrites the summary so far with the new turns", async () => {
		let asked: { system?: string; messages: Array<{ content: string }> } | undefined;
		const provider = {
			kind: "fake",
			modelId: "fake",
			async *stream(request: { system?: string; messages: Array<{ content: string }> }) {
				asked = request;
				yield { type: "text_delta", text: "rolled" };
				yield { type: "done" };
			},
		} as unknown as MainModelProvider;
		const out = await defaultSummarizer(provider)({
			session: session([]),
			messages: [{ kind: "turn", role: "user", content: "use teal" }],
			coversFromSeq: 0,
			coversToSeq: 0,
			previousSummary: "built a pricing page",
		});
		expect(out).toBe("rolled");
		expect(asked?.system).toBe(ROLLING_SUMMARIZER_PROMPT);
		expect(asked?.messages[0]?.content).toContain("## Summary so far\nbuilt a pricing page");
		expect(asked?.messages[0]?.content).toContain("user: use teal");
	});
});
