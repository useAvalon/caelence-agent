---
"@useavalon/caelence-agent": minor
---

Compaction keeps one rolling summary instead of a list that grows. The summarizer gets the summary so far as `previousSummary`; one that folds it in sets `foldsPreviousSummary` (the default summarizer does), its checkpoints are marked `rolling`, and `compactionSummaries` then sends only the summaries from the last rolling checkpoint on. A compaction covers only the messages that fit the summarizer's input, and an empty summary now fails the compaction instead of replacing the conversation with a placeholder. Sessions written before this, and summarizers that do not fold, behave as they did. `compactionSummaries`, `SummarizerFn` and `SummarizerInput` are exported.
