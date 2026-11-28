/**
 * The only module that imports @strands-agents/sdk.
 */

import type {
	ContextManagerStrategy,
	JSONSchema,
	Model,
	StreamOptions,
	ToolSpec,
} from "@strands-agents/sdk";
import {
	Agent,
	Message,
	type ModelStreamUpdateEvent,
	Offload,
	TextBlock,
	tool,
} from "@strands-agents/sdk";
import { OpenAIModel } from "@strands-agents/sdk/models/openai";
import { PRODUCT_NAME } from "../product.ts";
import { withAutoRouterFetch } from "./auto-router.ts";
import { errorMessage } from "./errors.ts";
import type {
	AgentEventEmitter,
	MainModelProvider,
	ProviderStreamEvent,
	ProviderTurnRequest,
} from "./events.ts";
import type { ToolResult } from "./mcp.ts";
import { DEFAULT_REASONING_EFFORT, type ReasoningEffort } from "./reasoning.ts";
import { addUsage, createUsageTrackingFetch, type TokenUsage } from "./usage.ts";

export const DEFAULT_MAIN_MODEL_MAX_TOKENS = 8192;

export interface AgentTool {
	name: string;
	description: string;
	inputSchema: Record<string, unknown>;
	invoke(input: Record<string, unknown>): Promise<ToolResult>;
}

export interface AgentConstructionInput {
	systemPrompt: string;
	tools: AgentTool[];
	provider: MainModelProvider;
	messages: Array<{ role: "user" | "assistant"; content: string }>;
	maxTokens?: number;
}

export interface ConstructedAgent {
	run(
		userMessage: string,
		emit: AgentEventEmitter,
		options?: { signal?: AbortSignal },
	): Promise<void>;
}

export type ConstructAgent = (input: AgentConstructionInput) => ConstructedAgent;

export type { ContextManagerStrategy };
export { Offload };

export interface CreateConstructAgentOptions {
	/** Strands context management, decided per turn (e.g. clear old tool results past a size). */
	contextManager?: (input: AgentConstructionInput) => ContextManagerStrategy | undefined;
}

export interface StrandsBackedProvider extends MainModelProvider {
	readonly sdkModel: Model;
	setReasoningSink?(sink: ((text: string) => void) | undefined): void;
}

function isStrandsBackedProvider(p: MainModelProvider): p is StrandsBackedProvider {
	return "sdkModel" in p && (p as StrandsBackedProvider).sdkModel !== undefined;
}

function parseToolInput(raw: string): Record<string, unknown> {
	if (raw.trim() === "") return {};
	try {
		const parsed = JSON.parse(raw);
		return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
	} catch {
		return {};
	}
}

async function* streamModelAsProviderEvents(
	model: Model,
	request: ProviderTurnRequest,
	signal?: AbortSignal,
): AsyncIterable<ProviderStreamEvent> {
	const messages = request.messages.map(
		(m) => new Message({ role: m.role, content: [new TextBlock(m.content)] }),
	);
	const options: StreamOptions = {};
	if (request.system) options.systemPrompt = request.system;
	if (request.tools?.length) {
		options.toolSpecs = request.tools.map(
			(t): ToolSpec => ({
				name: t.name,
				description: t.description,
				inputSchema: t.inputSchema as JSONSchema,
			}),
		);
	}

	let pendingTool: { id: string; name: string; input: string } | undefined;
	try {
		for await (const event of model.stream(messages, options)) {
			if (signal?.aborted) {
				yield { type: "done" };
				return;
			}
			switch (event.type) {
				case "modelContentBlockStartEvent":
					if (event.start?.type === "toolUseStart") {
						pendingTool = { id: event.start.toolUseId, name: event.start.name, input: "" };
					}
					break;
				case "modelContentBlockDeltaEvent":
					if (event.delta.type === "textDelta") {
						if (event.delta.text.length > 0) yield { type: "text_delta", text: event.delta.text };
					} else if (
						event.delta.type === "reasoningContentDelta" &&
						event.delta.text &&
						event.delta.text.length > 0
					) {
						yield { type: "reasoning_delta", text: event.delta.text };
					} else if (event.delta.type === "toolUseInputDelta" && pendingTool) {
						pendingTool.input += event.delta.input;
					}
					break;
				case "modelContentBlockStopEvent":
					if (pendingTool) {
						yield {
							type: "tool_call",
							id: pendingTool.id,
							name: pendingTool.name,
							input: parseToolInput(pendingTool.input),
						};
						pendingTool = undefined;
					}
					break;
				default:
					break;
			}
		}
		yield { type: "done" };
	} catch (err) {
		yield { type: "error", message: errorMessage(err) };
	}
}

function wrapModelAsProvider(
	model: Model,
	kind: string,
	modelId: string,
	takeUsage?: () => TokenUsage | undefined | Promise<TokenUsage | undefined>,
): StrandsBackedProvider {
	return {
		kind,
		modelId,
		sdkModel: model,
		takeUsage,
		stream(request, streamOptions) {
			return streamModelAsProviderEvents(model, request, streamOptions?.signal);
		},
	};
}

/**
 * OpenRouter provider routing: which hosts may serve a model, and in what order.
 * Sent as the request's `provider` field. See
 * https://openrouter.ai/docs/guides/routing/provider-selection
 */
export interface OpenRouterProviderRouting {
	/** Hosts to try first, in this order (provider slugs such as `"together"`). */
	order?: string[];
	/** Whether other hosts may serve the request when the listed ones cannot. Defaults to true. */
	allow_fallbacks?: boolean;
	/** Only these hosts. */
	only?: string[];
	/** Never these hosts. */
	ignore?: string[];
	/** Rank hosts by price, throughput or latency instead of OpenRouter's default balancing. */
	sort?: "price" | "throughput" | "latency";
	/** Only hosts that support every parameter in the request. */
	require_parameters?: boolean;
	/** `"deny"` keeps prompts away from hosts that may store or train on them. */
	data_collection?: "allow" | "deny";
	/** Only hosts serving these quantizations (`"fp8"`, `"bf16"`, …). */
	quantizations?: string[];
}

export function constructOpenRouterProvider(options: {
	apiKey: string;
	model: string;
	baseUrl: string;
	maxTokens?: number;
	/** OpenRouter reasoning effort. Defaults to low. */
	reasoningEffort?: ReasoningEffort;
	sessionId?: () => string | undefined;
	/** `X-Title` sent to OpenRouter, so usage can be told apart by purpose. Defaults to the product name. */
	title?: string;
	/**
	 * Which hosts serve this model. Pinning a short ordered list keeps the steps of
	 * one turn on the same host (and its prompt cache) and avoids slow hosts that
	 * OpenRouter's price-weighted default can pick.
	 */
	provider?: OpenRouterProviderRouting;
}): MainModelProvider {
	if (!options.apiKey.trim()) {
		return {
			kind: "openrouter",
			modelId: options.model,
			async *stream() {
				yield { type: "error", message: "OPENROUTER_API_KEY is not set." };
				yield { type: "done" };
			},
		};
	}
	let accumulated: TokenUsage | undefined;
	const probes = new Set<Promise<void>>();
	let reasoningSink: ((text: string) => void) | undefined;
	const model = new OpenAIModel({
		api: "chat",
		apiKey: options.apiKey,
		modelId: options.model,
		maxTokens: options.maxTokens ?? DEFAULT_MAIN_MODEL_MAX_TOKENS,
		params: {
			reasoning: {
				effort: options.reasoningEffort ?? DEFAULT_REASONING_EFFORT,
				exclude: false,
			},
			...(options.provider ? { provider: options.provider } : {}),
		},
		clientConfig: {
			baseURL: options.baseUrl.replace(/\/+$/, ""),
			defaultHeaders: {
				"HTTP-Referer": "https://caelence.com",
				"X-Title": options.title?.trim() || PRODUCT_NAME,
			},
			fetch: createUsageTrackingFetch(
				(usage) => {
					accumulated = addUsage(accumulated, usage);
				},
				withAutoRouterFetch(globalThis.fetch, {
					model: options.model,
					sessionId: options.sessionId,
				}),
				(text) => reasoningSink?.(text),
				(done) => {
					probes.add(done);
					void done.finally(() => probes.delete(done));
				},
			),
		},
	});
	const wrapped = wrapModelAsProvider(model, "openrouter", options.model, async () => {
		await Promise.all([...probes]);
		const usage = accumulated;
		accumulated = undefined;
		return usage;
	});
	wrapped.setReasoningSink = (sink) => {
		reasoningSink = sink;
	};
	return wrapped;
}

function toolResultToReturn(result: ToolResult): unknown {
	if (result.structuredContent) return result.structuredContent;
	return result.content.map((block) => block.text).join("\n");
}

export function createConstructAgent(options: CreateConstructAgentOptions = {}): ConstructAgent {
	return (input: AgentConstructionInput): ConstructedAgent => {
		if (!isStrandsBackedProvider(input.provider)) {
			throw new Error("createConstructAgent requires a Strands-backed MainModelProvider.");
		}
		const provider = input.provider;
		const model = provider.sdkModel;
		const tools = input.tools.map((agentTool: AgentTool) =>
			tool({
				name: agentTool.name,
				description: agentTool.description,
				inputSchema: agentTool.inputSchema as JSONSchema,
				callback: async (rawInput: unknown) => {
					const result = await agentTool.invoke((rawInput ?? {}) as Record<string, unknown>);
					return toolResultToReturn(result) as never;
				},
			}),
		);
		const seededMessages = input.messages.map(
			(m) => new Message({ role: m.role, content: [new TextBlock(m.content)] }),
		);
		const contextManager = options.contextManager?.(input);
		const agent = new Agent({
			model,
			systemPrompt: input.systemPrompt,
			tools,
			...(seededMessages.length > 0 ? { messages: seededMessages } : {}),
			...(contextManager !== undefined ? { contextManager } : {}),
		});

		return {
			async run(userMessage, emit, options) {
				const invokeOptions = options?.signal ? { cancelSignal: options.signal } : {};
				provider.setReasoningSink?.((text) => emit({ kind: "reasoning_delta", text }));
				try {
					for await (const event of agent.stream(userMessage, invokeOptions)) {
						if (event.type === "modelStreamUpdateEvent") {
							const modelEvent = (event as ModelStreamUpdateEvent).event;
							if (modelEvent.type !== "modelContentBlockDeltaEvent") continue;
							if (modelEvent.delta.type === "textDelta" && modelEvent.delta.text.length > 0) {
								emit({ kind: "text_delta", text: modelEvent.delta.text });
							} else if (
								modelEvent.delta.type === "reasoningContentDelta" &&
								modelEvent.delta.text &&
								modelEvent.delta.text.length > 0
							) {
								emit({ kind: "reasoning_delta", text: modelEvent.delta.text });
							}
						}
					}
				} catch (err) {
					if (options?.signal?.aborted) return;
					const name =
						err && typeof err === "object" ? (err as { name?: unknown }).name : undefined;
					if (name === "AbortError" || name === "CancelledError") return;
					throw err;
				} finally {
					provider.setReasoningSink?.(undefined);
				}
			},
		};
	};
}
