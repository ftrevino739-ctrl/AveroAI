# Community GPU Worker and outbound jobs

The public chat never reaches a node URL that the browser can see. There are two server-side transports:

- **Inbound:** the control plane calls `https://node/v1/node/infer` with HMAC. The node must be reachable from Aveiro and must not expose plain HTTP on the public internet.
- **Outbound:** the operator opens only outbound HTTPS. The node heartbeats as before, then claims queued jobs from `POST /api/provider-nodes/jobs/claim` and posts ordered fragments to `POST /api/provider-nodes/jobs/events`. This works behind NAT. Registration uses `transport: "outbound"` and stores `outbound://pull`.

Every claim and event is HMAC-SHA256 bound to the path, timestamp, nonce, node ID and raw body. Nonces cannot be replayed across heartbeat, claim and events. A revoked node fails closed. Jobs carry the prompt and the exact model ID, not the Aveiro account ID. The operator can still read prompts processed on that machine.

The scheduler may try a second ready node for the **same** model if the first returns 502, 503 or 504 before tokens start. It does not change models.

`AVEIRO_EXECUTION_CLASS=simulated` is a test double. Production and the default registry reject it, so a simulated runtime cannot appear in the user catalogue.

Distributed execution is not enabled. See [DISTRIBUTED-INFERENCE.md](./DISTRIBUTED-INFERENCE.md).
