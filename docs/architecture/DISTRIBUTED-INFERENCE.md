# Distributed inference

Aveiro currently executes a model only when one approved node has the full checkpoint loaded.

Petals and hivemind can split some transformer stacks across volunteers, but that support is model-specific and was **not** verified for the GGUF checkpoints in `community-worker/catalog.json` (Qwen2.5, DeepSeek distill, Mistral, Llama 3.2, Gemma 2 or gpt-oss). vLLM tensor or pipeline parallelism needs a cluster with a fast interconnect, not unrelated NATed PCs. Because of that, Aveiro does not route user traffic through Petals, vLLM distributed mode or a homemade layer pipeline.

`lib/distributed-scheduler.ts` can check whether advertised layer ranges cover a model without gaps. Even when the coverage is complete, the plan returns `executable: false`. Turning on `AVEIRO_EXPERIMENTAL_PIPELINE=enabled` only changes the diagnostic text. It does not load weights or emit tokens.

A future distributed engine has to be proven on one exact checkpoint, with authentication between shards and with the same rule as today: never swap the user's selected model for a different one.
