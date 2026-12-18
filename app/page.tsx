"use client";
import { useEffect,useLayoutEffect,useMemo,useRef,useState } from "react";
import { ArrowUp, Check, ChevronDown, CircleHelp, Copy, Download, FileText, Menu, MessageSquarePlus, Moon, Paperclip, PanelLeftClose, Search, Settings2, Sun, Trash2, X } from "lucide-react";
import type { ModelInfo } from "@/lib/models";
import { apiFetch, appHref } from "@/lib/public-api";
import { MessageContent } from "./message-content";

type Message={role:"user"|"assistant";content:string;modelName?:string};
type Chat={id:string;title:string;messages:Message[];updatedAt:number};
const starters=["¿Cómo organizo una semana de estudio?","Explícame esto con un ejemplo.","Ayúdame a escribir un mensaje breve."];

export default function Home(){
 const [availableModels,setAvailableModels]=useState<ModelInfo[]>([]),[chats,setChats]=useState<Chat[]>([]),[activeId,setActiveId]=useState(""),[hydrated,setHydrated]=useState(false);
 const [modelId,setModelId]=useState(""),[modelOpen,setModelOpen]=useState(false),[modelQuery,setModelQuery]=useState("");
 const [input,setInput]=useState(""),[sending,setSending]=useState(false),[sidebarOpen,setSidebarOpen]=useState(true),[settingsOpen,setSettingsOpen]=useState(false),[settingsSection,setSettingsSection]=useState<"appearance"|"models"|"privacy"|"account">("appearance"),[dark,setDark]=useState(false),[themePref,setThemePref]=useState<"light"|"dark"|"system">("system"),[themeLabel,setThemeLabel]=useState("Cambiar apariencia"),[error,setError]=useState("");
 const [attachment,setAttachment]=useState(""),[copied,setCopied]=useState(false),[communityReady,setCommunityReady]=useState(false),[backendNote,setBackendNote]=useState(""),[accountEmail,setAccountEmail]=useState("");
 const bottomRef=useRef<HTMLDivElement>(null),textareaRef=useRef<HTMLTextAreaElement>(null),fileRef=useRef<HTMLInputElement>(null),abortRef=useRef<AbortController|null>(null);
 const activeChat=chats.find(c=>c.id===activeId),selectedModel=availableModels.find(m=>m.id===modelId)||availableModels[0];
 const filteredModels=useMemo(()=>availableModels.filter(m=>(m.name+" "+m.provider+" "+m.description).toLowerCase().includes(modelQuery.toLowerCase())),[modelQuery,availableModels]);
 useLayoutEffect(()=>{const media=window.matchMedia("(prefers-color-scheme: dark)");const sync=()=>{const saved=localStorage.getItem("avero-theme");const pref=saved==="dark"||saved==="light"?saved:"system" as const;const theme=pref==="system"?(media.matches?"dark":"light"):pref;document.documentElement.dataset.theme=theme;setThemePref(pref);setDark(theme==="dark");setThemeLabel(theme==="dark"?"Cambiar a tema claro":"Cambiar a tema oscuro");};sync();media.addEventListener("change",sync);const narrow=window.matchMedia("(max-width: 720px)");const closeIfNarrow=()=>{if(narrow.matches)setSidebarOpen(false);};closeIfNarrow();narrow.addEventListener("change",closeIfNarrow);return()=>{media.removeEventListener("change",sync);narrow.removeEventListener("change",closeIfNarrow);};},[]);
 useEffect(()=>{try{const raw=localStorage.getItem("avero-chats");if(raw){const parsed=JSON.parse(raw) as Chat[];if(Array.isArray(parsed)){setChats(parsed);if(parsed[0])setActiveId(parsed[0].id);}}}catch{localStorage.removeItem("avero-chats");}setHydrated(true);},[]);
 useEffect(()=>{if(hydrated)localStorage.setItem("avero-chats",JSON.stringify(chats));},[chats,hydrated]);
 useEffect(()=>{let cancelled=false;const loadCommunityStatus=async()=>{try{const response=await apiFetch("/api/providers",{cache:"no-store"});if(!response.ok)throw new Error("No se pudo consultar el servicio.");const data=await response.json();if(cancelled)return;if(data.inferencePolicy!=="open-weights-community-only"||!Array.isArray(data.models))throw new Error("Este servidor todavía no publica modelos.");const community=(data.providers||[]).find((provider:{id:string;configured?:boolean})=>provider.id==="community");setCommunityReady(Boolean(community?.configured));setAvailableModels(data.models);setModelId(current=>data.models.some((model:{id:string})=>model.id===current)?current:(data.models[0]?.id||""));setBackendNote("");}catch(reason){if(!cancelled){setCommunityReady(false);setAvailableModels([]);setModelId("");setBackendNote(reason instanceof Error?reason.message:"No se pudo consultar el servicio.");}}};void loadCommunityStatus();const interval=window.setInterval(()=>void loadCommunityStatus(),30000);return()=>{cancelled=true;window.clearInterval(interval);};},[]);
 useEffect(()=>{let cancelled=false;apiFetch("/api/auth/session",{cache:"no-store"}).then(async response=>{if(!response.ok||cancelled)return;const data=await response.json();if(data.authenticated&&data.user?.email)setAccountEmail(String(data.user.email));}).catch(()=>{});return()=>{cancelled=true;};},[]);
 useEffect(()=>{bottomRef.current?.scrollIntoView({behavior:"smooth"});},[activeChat?.messages,sending]);
 useEffect(()=>{const onKey=(e:KeyboardEvent)=>{if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==="k"){e.preventDefault();newChat();}if(e.key==="Escape"){setModelOpen(false);setSettingsOpen(false);}};window.addEventListener("keydown",onKey);return()=>window.removeEventListener("keydown",onKey);},[]);
 function applyTheme(next:"dark"|"light"|"system"){if(next==="system")localStorage.removeItem("avero-theme");else localStorage.setItem("avero-theme",next);const theme=next==="system"?(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light"):next;document.documentElement.dataset.theme=theme;setThemePref(next);setDark(theme==="dark");setThemeLabel(theme==="dark"?"Cambiar a tema claro":"Cambiar a tema oscuro");}
 function toggleTheme(){applyTheme(document.documentElement.dataset.theme==="dark"?"light":"dark");}
 function openSettings(section:"appearance"|"models"|"privacy"|"account"="appearance"){setSettingsSection(section);setSettingsOpen(true);setModelOpen(false);}
 function resizeComposer(){const el=textareaRef.current;if(!el)return;el.style.height="0px";el.style.height=Math.min(160,el.scrollHeight)+"px";}
 function newChat(){const id=crypto.randomUUID();setChats(p=>[{id,title:"Nueva conversación",messages:[],updatedAt:Date.now()},...p]);setActiveId(id);setError("");setInput("");}
 function removeChat(id:string){setChats(p=>p.filter(c=>c.id!==id));if(activeId===id)setActiveId(chats.find(c=>c.id!==id)?.id||"");}
 async function send(value=input){
  const text=value.trim();if((!text&&!attachment)||sending)return;if(!selectedModel){setError("No hay un modelo disponible. Aparecerá cuando un nodo autorizado esté conectado.");return;}
  const prompt=attachment?text+"\n\n[Archivo adjunto: "+attachment+"]":text;
  const id=activeId||crypto.randomUUID(),old=chats.find(c=>c.id===id),prior=old?.messages||[];
  const title=old?.title==="Nueva conversación"||old?.title==="New conversation"||!old?prompt.slice(0,46):old.title;
  const next=[...prior,{role:"user" as const,content:prompt},{role:"assistant" as const,content:"",modelName:selectedModel.name}];
  setChats(p=>old?p.map(c=>c.id===id?{...c,title,messages:next,updatedAt:Date.now()}:c):[{id,title,messages:next,updatedAt:Date.now()},...p]);
  setActiveId(id);setInput("");setAttachment("");setSending(true);setError("");if(textareaRef.current)textareaRef.current.style.height="44px";
  const controller=new AbortController();abortRef.current=controller;
  try{
   const res=await apiFetch("/api/chat",{method:"POST",headers:{"content-type":"application/json"},signal:controller.signal,body:JSON.stringify({model:modelId,messages:[...prior,{role:"user",content:prompt}]})});
   if(!res.ok){const data=await res.json().catch(()=>({}));throw new Error(data.error||"No se pudo conectar con el proveedor.");}
   if(!res.body)throw new Error("El proveedor no devolvió una respuesta.");
   const reader=res.body.getReader(),decoder=new TextDecoder();
   while(true){const {done,value}=await reader.read();if(done)break;const chunk=decoder.decode(value,{stream:true});if(chunk)setChats(p=>p.map(c=>c.id===id?{...c,messages:c.messages.map((m,i)=>i===c.messages.length-1?{...m,content:m.content+chunk}:m)}:c));}
  }catch(e){if(e instanceof Error&&e.name==="AbortError"){setChats(p=>p.map(c=>c.id===id?{...c,messages:c.messages.map((m,i)=>i===c.messages.length-1&&!m.content?{...m,content:"Generación detenida."}:m)}:c));}else{setError(e instanceof Error?e.message:"Error inesperado.");setChats(p=>p.map(c=>c.id===id?{...c,messages:c.messages.slice(0,-1)}:c));}}
  finally{setSending(false);abortRef.current=null;textareaRef.current?.focus();}
 }
 function stop(){abortRef.current?.abort();}
 async function copy(text:string){await navigator.clipboard.writeText(text);setCopied(true);setTimeout(()=>setCopied(false),1300);}
 function exportChats(){const blob=new Blob([JSON.stringify(chats,null,2)],{type:"application/json"});const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="averoai-conversations.json";a.click();URL.revokeObjectURL(url);}
 async function readFile(file?:File){if(!file)return;if(file.size>150_000){setError("El archivo supera el límite de 150 KB.");return;}const content=await file.text();setAttachment(file.name+"\n"+content.slice(0,12000));setError("");}
 const accountTitle=accountEmail?accountEmail.split("@")[0]:"Cuenta";
 const accountHint=accountEmail||"Iniciar sesión";
 const accountInitial=(accountEmail||"A").slice(0,1).toUpperCase();
 return (
  <main className={sidebarOpen?"app-shell sidebar-open":"app-shell"}>
   {sidebarOpen&&<button type="button" className="sidebar-scrim" aria-label="Cerrar menú" onClick={()=>setSidebarOpen(false)}/>}
   {sidebarOpen&&(
    <aside className="sidebar">
     <div className="brand"><span>AveroAI</span><button className="icon-button sidebar-toggle" onClick={()=>setSidebarOpen(false)} aria-label="Ocultar menú"><PanelLeftClose size={16}/></button></div>
     <button className="new-chat" onClick={newChat}><MessageSquarePlus size={16}/> Nueva conversación <span>⌘K</span></button>
     {chats.length>0&&<div className="side-label">Recientes</div>}
     <div className="chat-list">{chats.map(c=>(
      <div key={c.id} className={c.id===activeId?"chat-item active":"chat-item"}>
       <button onClick={()=>{setActiveId(c.id);setError("");if(window.matchMedia("(max-width: 720px)").matches)setSidebarOpen(false);}}>{c.title}</button>
       <button className="delete-chat" onClick={()=>removeChat(c.id)} aria-label="Eliminar conversación"><Trash2 size={14}/></button>
      </div>
     ))}</div>
     <div className="sidebar-bottom">
      <a className="profile-link" href={appHref("/auth")}>
       <span className="user-avatar">{accountInitial}</span>
       <span className="user-meta"><strong>{accountTitle}</strong><span>{accountHint}</span></span>
      </a>
      <button className="icon-button" onClick={()=>openSettings()} aria-label="Configuración"><Settings2 size={16}/></button>
     </div>
    </aside>
   )}
   <section className="workspace">
    <header className="topbar">
     <div className="topbar-left">
      {!sidebarOpen&&<button className="icon-button" onClick={()=>setSidebarOpen(true)} aria-label="Mostrar menú"><Menu size={16}/></button>}
      <span className="breadcrumb">{activeChat?.title||"Nueva conversación"}</span>
     </div>
     <div className="model-wrap">
      <button type="button" className="model-select" aria-expanded={modelOpen} aria-haspopup="listbox" onClick={()=>setModelOpen(!modelOpen)}>
       <span><strong>{selectedModel?.name||"Sin modelos"}</strong></span>
       <ChevronDown size={15}/>
      </button>
      {modelOpen&&(
       <div className="model-menu" role="listbox" aria-label="Modelos">
        <div className="model-search"><Search size={14}/><input value={modelQuery} onChange={e=>setModelQuery(e.target.value)} placeholder="Buscar" aria-label="Buscar modelos"/></div>
        {filteredModels.map(m=>(
         <button key={m.id} role="option" aria-selected={m.id===modelId} onClick={()=>{setModelId(m.id);setModelOpen(false);setModelQuery("");}} className={m.id===modelId?"model-option chosen":"model-option"}>
          <span><strong>{m.name}</strong><small>{[m.provider,m.description].filter(Boolean).join(" · ")}</small></span>
          {m.id===modelId&&<Check size={15}/>}
         </button>
        ))}
        {!filteredModels.length&&<p className="empty-search">No hay modelos conectados.</p>}
        <button className="model-explore" onClick={()=>openSettings("models")}>Ver modelos</button>
       </div>
      )}
     </div>
     <div className="topbar-right">
      <a className="account-link" href={appHref("/auth")}>{accountEmail?"Cuenta":"Entrar"}</a>
      <button type="button" className="theme-toggle" onClick={toggleTheme} aria-label={themeLabel}>
       <span className="theme-glyph theme-glyph-sun"><Sun size={16}/></span>
       <span className="theme-glyph theme-glyph-moon"><Moon size={16}/></span>
       <span className="theme-tip theme-tip-to-light">Tema claro</span>
       <span className="theme-tip theme-tip-to-dark">Tema oscuro</span>
      </button>
      <button className="icon-button header-settings" onClick={()=>openSettings()} aria-label="Configuración"><Settings2 size={16}/></button>
     </div>
    </header>
    {settingsOpen ? (
     <div className="settings-view">
      <nav className="settings-nav" aria-label="Ajustes">
       <div className="settings-nav-head"><strong>Ajustes</strong><button type="button" className="icon-button" onClick={()=>setSettingsOpen(false)} aria-label="Cerrar ajustes"><X size={16}/></button></div>
       {([["appearance","Apariencia"],["models","Modelos"],["privacy","Privacidad"],["account","Cuenta"]] as const).map(([id,label])=>(
        <button type="button" key={id} className={settingsSection===id?"active":""} aria-current={settingsSection===id?"page":undefined} onClick={()=>setSettingsSection(id)}>{label}</button>
       ))}
      </nav>
      <div className="settings-panel">
       {settingsSection==="appearance"&&(
        <>
         <h2>Apariencia</h2>
         <div className="setting-row">
          <div><strong>Tema</strong><span>Se guarda en este navegador. Si eliges sistema, sigue al dispositivo.</span></div>
          <div className="segment" role="group" aria-label="Tema">
           <button type="button" aria-pressed={themePref==="light"} onClick={()=>applyTheme("light")}>Claro</button>
           <button type="button" aria-pressed={themePref==="dark"} onClick={()=>applyTheme("dark")}>Oscuro</button>
           <button type="button" aria-pressed={themePref==="system"} onClick={()=>applyTheme("system")}>Sistema</button>
          </div>
         </div>
         <p className="settings-meta">En uso: {dark?"oscuro":"claro"}.</p>
        </>
       )}
       {settingsSection==="models"&&(
        <>
         <h2>Modelos</h2>
         <p>{communityReady?"Solo se muestran modelos con un nodo autorizado y activo.":(backendNote||"Ningún nodo está publicando modelos ahora.")}</p>
         <div className="model-list">
          {availableModels.map(m=>(
           <article key={m.id}>
            <div><strong>{m.name}</strong><span>{m.provider}</span></div>
            {m.description&&<p>{m.description}</p>}
            <small>{[m.license,m.context,m.privacy].filter(Boolean).join(" · ")}</small>
           </article>
          ))}
         </div>
         {!availableModels.length&&<p className="settings-empty">No hay modelos conectados.</p>}
        </>
       )}
       {settingsSection==="privacy"&&(
        <>
         <h2>Privacidad</h2>
         <div className="setting-row">
          <div><strong>Conversaciones</strong><span>Se guardan en este navegador. No hay copia en la nube.</span></div>
          <button type="button" className="secondary-button" onClick={exportChats}><Download size={14}/> Exportar</button>
         </div>
        </>
       )}
       {settingsSection==="account"&&(
        <>
         <h2>Cuenta</h2>
         <div className="setting-row">
          <div><strong>{accountEmail||"Sin sesión"}</strong><span>{accountEmail?"El acceso se hizo con un enlace al correo.":"Entra con un enlace que te enviamos al correo."}</span></div>
          <a className="secondary-button" href={appHref("/auth")}>{accountEmail?"Gestionar sesión":"Iniciar sesión"}</a>
         </div>
        </>
       )}
      </div>
     </div>
    ) : (
     <>
      <div className="conversation">
       {!activeChat?.messages.length ? (
        <div className="welcome">
         <h1>¿En qué puedo ayudarte?</h1>
         <div className="prompt-grid">{starters.map(s=><button key={s} onClick={()=>send(s)}>{s}</button>)}</div>
         {(backendNote||!communityReady)&&<p className="welcome-note">{backendNote||"Los modelos aparecen cuando hay un nodo autorizado."}</p>}
        </div>
       ) : (
        <div className="messages">
         {activeChat.messages.map((m,i)=>(
          <article className={m.role==="user"?"message user-message":"message assistant-message"} key={i}>
           <div className="message-body">
            <div className="message-content">{!m.content&&sending&&i===activeChat.messages.length-1?<span className="typing"><i/><i/><i/></span>:<MessageContent text={m.content}/>}</div>
            {m.role==="assistant"&&m.content&&<button className="copy-response" onClick={()=>copy(m.content)}><Copy size={13}/>{copied?"Copiado":"Copiar"}</button>}
           </div>
          </article>
         ))}
         <div ref={bottomRef}/>
        </div>
       )}
      </div>
      {error&&<div className="error-banner" role="alert"><CircleHelp size={15}/>{error}<button onClick={()=>setError("")} aria-label="Cerrar aviso"><X size={14}/></button></div>}
      <div className="composer-area">
       <div className="composer">
        {attachment&&<div className="attachment-chip"><FileText size={14}/><span>{attachment.split("\n")[0]}</span><button onClick={()=>setAttachment("")} aria-label="Quitar archivo"><X size={13}/></button></div>}
        <textarea ref={textareaRef} value={input} onChange={e=>{setInput(e.target.value);resizeComposer();}} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send();}}} placeholder="Escribe un mensaje" rows={1}/>
        <div className="composer-footer">
         <div className="composer-tools">
          <button className="icon-button" onClick={()=>fileRef.current?.click()} aria-label="Adjuntar archivo"><Paperclip size={16}/></button>
          <input ref={fileRef} type="file" accept=".txt,.md,.csv,.json,.log" hidden onChange={e=>readFile(e.target.files?.[0])}/>
          <span className="composer-hint">Enter envía · Mayús + Enter nueva línea</span>
         </div>
         {sending
          ? <button className="send-button stop-button" onClick={stop} aria-label="Detener"><span/></button>
          : <button className="send-button" onClick={()=>send()} disabled={!input.trim()&&!attachment} aria-label="Enviar"><ArrowUp size={16}/></button>}
        </div>
       </div>
       <div className="disclaimer">Las respuestas pueden equivocarse.</div>
      </div>
     </>
    )}
   </section>
  </main>
 );
}
