# AveroAI Community GPU Worker

Este proceso lo instala un operador que aporta una GPU o una CPU modesta. El usuario final de AveroAI no lo instala y no ve estas credenciales.

El worker:

- Detecta CPU, RAM y GPU NVIDIA mediante `nvidia-smi` cuando existe.
- Muestra solo modelos del catálogo fijo en `catalog.json`.
- Descarga automáticamente únicamente los GGUF oficiales de Hugging Face que tienen URL, tamaño y SHA-256 fijados.
- Puede arrancar un runtime simulado para pruebas. Ese runtime se identifica como simulado y el catálogo público lo rechaza salvo un flag de test que no debe usarse en producción.
- Se conecta hacia afuera con HTTPS firmado. No necesita abrir un puerto público ni una IP fija: reclama trabajos y devuelve fragmentos por la API de Aveiro.
- No recibe la identidad de la cuenta. El operador del nodo sí puede ver los prompts que procesa su máquina. Eso no es privacidad de extremo a extremo.

## Requisitos

- Node.js 22 o superior.
- Para inferencia real: [llama.cpp](https://github.com/ggerganov/llama.cpp) con el binario `llama-server`, o la ruta en `AVEIRO_LLAMA_SERVER_BIN`.
- Un nodo ya creado por un administrador de Aveiro (`POST /api/admin/provider-nodes` con `"transport": "outbound"`).
- El ID de modelo debe estar en `AVEIRO_APPROVED_COMMUNITY_MODELS` del servidor y en `AVEIRO_ALLOWED_MODELS` del nodo.

Linux, Ubuntu, Fedora y Windows pueden ejecutar el worker. En macOS funciona el mismo proceso Node; la GPU Metal depende de que `llama-server` haya sido compilado con soporte Metal en esa máquina. No se promete aceleración en gráficos integrados Radeon.

## Instalación

Desde la raíz del repositorio:

```bash
node community-worker/cli.mjs doctor
node community-worker/cli.mjs catalog
```

`doctor` dice qué IDs caben en la RAM o VRAM detectada. Caber no significa que el modelo esté descargado ni aprobado.

Descarga verificada del único checkpoint que el worker instala solo hoy:

```bash
node community-worker/cli.mjs pull qwen2.5-0.5b-instruct-q4_k_m
```

Ese archivo es `Qwen/Qwen2.5-0.5B-Instruct-GGUF`, licencia Apache-2.0, cuantización Q4_K_M. Si el SHA-256 no coincide, el parcial se borra.

El resto del catálogo (Qwen 1.5B/7B, DeepSeek R1 Distill 1.5B, Mistral 7B Instruct v0.3, Llama 3.2 1B, Gemma 2 2B, gpt-oss-20b) aparece para revisión. `pull` se niega a bajarlos porque no hay un archivo y hash fijados en este repositorio.

## Servir un modelo real

1. Instala `llama-server`.
2. Descarga o coloca el GGUF revisado.
3. Arranca el runtime solo en loopback:

```bash
llama-server -m community-worker/models/qwen2.5-0.5b-instruct-q4_k_m.gguf --alias qwen2.5-0.5b-instruct-q4_k_m --host 127.0.0.1 --port 8088 -c 8192 --jinja
```

4. En otra terminal, arranca el Provider Node apuntando a ese runtime y al origen público de Aveiro:

```bash
export AVEIRO_NODE_ID="avn_..."
export AVEIRO_NODE_SECRET="..."
export AVEIRO_ALLOWED_MODELS="qwen2.5-0.5b-instruct-q4_k_m"
export LOCAL_INFERENCE_BASE_URL="http://127.0.0.1:8088/v1"
export AVEIRO_BIND_HOST="127.0.0.1"
export AVEIRO_EXECUTION_CLASS="live"
export AVEIRO_CONTROL_PLANE_URL="https://tu-dominio"
node provider-node/server.mjs
```

5. Para nodos detrás de NAT, el control plane debe haber registrado el nodo con `transport: outbound`. El worker reclama trabajos firmados; no publiques el puerto 8787.

El bucle de reclamo está en `community-worker/outbound-client.mjs`. Úsalo junto al Provider Node local: el control plane no tiene que entrar a la red del operador.

## Prueba simulada

No es inferencia y no debe presentarse como un modelo disponible.

```bash
export AVEIRO_WORKER_SIMULATED_ACK="I_UNDERSTAND_THIS_IS_NOT_A_MODEL"
node community-worker/cli.mjs serve --model qwen2.5-0.5b-instruct-q4_k_m --engine simulated
```

El control plane rechaza heartbeats con `executionClass: "simulated"` a menos que `AVEIRO_ALLOW_SIMULATED_RUNTIME=true` y el proceso no esté en `NODE_ENV=production`. No actives ese flag en el despliegue público.

## Parar

`Ctrl+C` en los procesos `llama-server`, Provider Node y worker. No hay un modelo residente fuera de esos procesos.

## Qué no hace

- No ejecuta Petals ni parte un modelo entre varias GPUs. La cobertura de capas experimental no produce tokens.
- No descarga pesos de GPT, Claude o Grok. Esos conectores están desactivados.
- No abre túneles WireGuard ni Cloudflare por sí solo. El canal saliente HTTPS firmado es la vía compatible con Vercel y con NAT. Un túnel puede usarse delante del modo inbound antiguo, pero el túnel no sustituye la firma HMAC ni la revocación.
