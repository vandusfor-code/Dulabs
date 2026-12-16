"use client";
import {useEffect,useRef,useState} from "react";
import {createClient} from "@supabase/supabase-js";
import {Route,LockKeyhole,ArrowRight,ScanLine} from "lucide-react";

const enc=new TextEncoder();
async function hash(value:Uint8Array<ArrayBuffer>){
 return new Uint8Array(await crypto.subtle.digest("SHA-256",value));
}
type Snapshot={status:string;qr:string;received:number};
const blank={status:"Acceso privado",qr:"",received:0};
export default function DuGo(){
 const [data,set]=useState<Snapshot>(blank);
 const [active,activate]=useState(false);
 const close=useRef(()=>{});
 const start=useRef(()=>{});
 useEffect(()=>()=>close.current(),[]);
 async function enter(pass:string){
  const [secret,anon]=pass.trim().split(":");
  if(!/^[a-f0-9]{64}$/.test(secret)||!anon){set({...blank,status:"Revisa tu pase privado"});return}
  activate(true);set({...blank,status:"Buscando el servicio…"});
  try{
   const token=JSON.parse(atob(anon.split(".")[1].replace(/-/g,"+").replace(/_/g,"/")));
   if(token.role!=="anon"||!/^[a-z0-9]{20}$/.test(token.ref))throw Error();
   const raw=await hash(enc.encode(secret));
   const key=await crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"]);
   const topic="dugo-"+Array.from(await hash(raw),n=>n.toString(16).padStart(2,"0")).join("");
   const client=createClient("https://"+token.ref+".supabase.co",anon,{auth:{autoRefreshToken:false,persistSession:false,detectSessionInUrl:false}});
   const room=client.channel(topic);
   let live=true,last=Date.now(),latest="",connected=false;
   const send=async(action:string)=>{
    if(!live||!connected)return;
    const id=crypto.randomUUID();latest=id;
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:"AES-GCM",iv},key,enc.encode(JSON.stringify({action,id,at:Date.now()})));
    const body=new Uint8Array(12+ciphertext.byteLength);
    body.set(iv);body.set(new Uint8Array(ciphertext),12);
    await room.send({type:"broadcast",event:"query",payload:{data:btoa(Array.from(body,n=>String.fromCharCode(n)).join(""))}});
   };
   start.current=()=>void send("start");
   const timer=setInterval(()=>{
    if(Date.now()-last>14000)set({...blank,status:"Sin respuesta. Comprueba el pase y el servicio de DuGo."});
    if(document.visibilityState==="visible")void send("status");
   },5000);
   close.current=()=>{live=false;clearInterval(timer);void client.removeChannel(room);start.current=()=>{}};
   room.on("broadcast",{event:"result"},async({payload})=>{
    try{
     if(typeof payload.data!=="string"||payload.data.length>50000)return;
     const bytes=Uint8Array.from(atob(payload.data),c=>c.charCodeAt(0));
     const plain=await crypto.subtle.decrypt({name:"AES-GCM",iv:bytes.slice(0,12)},key,bytes.slice(12));
     const result=JSON.parse(new TextDecoder().decode(plain));
     if(!live||result.id!==latest||Math.abs(Date.now()-result.at)>60000)return;
     latest="";last=Date.now();
     set({status:result.status,qr:result.qr.startsWith("data:image/png;base64,")?result.qr:"",received:result.received});
    }catch{return}
   }).subscribe(state=>{connected=state==="SUBSCRIBED";if(connected)void send("start")});
  }catch{close.current();activate(false);set({...blank,status:"Pase no válido"})}
 }
 return <main className="min-h-screen bg-[#f6f7f5] text-[#141715] px-5 pb-12">
 <header className="mx-auto flex max-w-5xl items-center gap-2 py-7 border-b border-black/10"><Route size={25}/><strong className="text-xl tracking-tight">DuGo</strong><span className="text-sm text-gray-600">by DuLabs</span><span className="ml-auto text-xs font-medium border border-black/15 rounded-full px-3 py-1"><a className="underline" href="/dugo/portal">Portal DuGo</a></span></header>
 <div className="mx-auto max-w-5xl grid items-center gap-10 pt-12 md:grid-cols-2 md:pt-24">
 <section><div className="text-sm flex gap-2 items-center mb-6"><ScanLine size={19}/> WhatsApp · Dispositivos vinculados</div>
 <h1 className="text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.08]">Conecta tu WhatsApp con DuGo</h1>
 <ol className="list-decimal pl-5 space-y-3 my-8 text-[16px] leading-6 text-gray-700"><li>Abre WhatsApp en tu teléfono.</li><li>En el menú o en Configuración, elige <b>Dispositivos vinculados</b>.</li><li>Toca <b>Vincular un dispositivo</b> y escanea el QR de esta pantalla.</li></ol>
 <p className="text-xs leading-5 text-gray-600">DuGo usa Baileys, una integración no oficial. WhatsApp podría restringir el número. Usa una cuenta de prueba y desvincúlala desde el teléfono al terminar.</p></section>
 <section className="bg-white rounded-3xl border border-black/10 p-6 sm:p-9 shadow-sm">
 <div role="status" className="flex items-center gap-3 font-semibold mb-5"><LockKeyhole size={18}/>{data.status}</div>
 {!active?<form onSubmit={e=>{e.preventDefault();const input=e.currentTarget.elements.namedItem("pass") as HTMLInputElement;const value=input.value;input.value="";void enter(value)}}>
 <label className="text-sm">Pase de propietario<input className="mt-2 w-full rounded-xl border border-gray-300 p-3" autoComplete="off" required type="password" name="pass" placeholder="Pega tu pase privado"/></label>
 <button type="submit" className="w-full my-5 bg-black text-white p-3 rounded-xl flex justify-center gap-2">Mostrar QR <ArrowRight size={20}/></button>
 <p className="text-sm text-gray-600 leading-6">En el equipo de DuGo, ejecuta <b>Abrir-DuGo.cmd</b> y pega el pase con Ctrl + V. No lo compartas.</p></form>:<>
 {data.qr?<><img className="w-full max-w-[370px] mx-auto" src={data.qr} alt="Código QR de vinculación de WhatsApp"/><p className="text-sm text-center">El código se actualiza automáticamente.</p></>:data.status==="Conectado"?<p>Desde otro número envía <b>DuGo prueba</b>. Mensajes de prueba detectados en esta ejecución: {data.received}.</p>:<button className="w-full py-3 bg-black text-white rounded-xl" onClick={()=>start.current()}>Volver a solicitar QR</button>}
 <button className="mt-6 text-sm underline" onClick={()=>{close.current();activate(false);set(blank)}}>Cerrar panel</button></>}
 </section></div></main>
}

