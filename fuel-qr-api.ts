import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.8';
const headers={'Access-Control-Allow-Origin':'https://gabovernal-lgtm.github.io','Access-Control-Allow-Headers':'authorization, x-client-info, apikey, content-type','Access-Control-Allow-Methods':'POST, OPTIONS','Content-Type':'application/json','Cache-Control':'no-store'};
const response=(body:unknown,status=200)=>new Response(JSON.stringify(body),{status,headers});
const uuid=(v:unknown)=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
const isPin=(value:unknown):value is string=>typeof value==='string'&&/^[0-9]{4}$/.test(value);
const isEmail=(value:unknown):value is string=>typeof value==='string'&&value.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
function normalizeRut(value:unknown){
 if(typeof value!=='string'||value.length>24)return null;
 const rut=value.trim().toUpperCase().replace(/[. -]/g,'');
 if(!/^[1-9][0-9]{0,7}[0-9K]$/.test(rut))return null;
 let total=0,factor=2;
 for(let i=rut.length-2;i>=0;i--){
  total+=Number(rut[i])*factor;
  factor=factor===7?2:factor+1;
 }
 const check='0123456789K'[(11-total%11)%11];
 return rut.at(-1)===check?rut:null;
}
async function provisionAccount(db:ReturnType<typeof createClient>,body:any,rut:string,pending:boolean){
 const email=body.email.trim().toLowerCase();
 const {data,error}=await db.auth.admin.createUser({email,email_confirm:true});
 if(error)return response({error:'No se pudo crear la cuenta. Revisa los datos o comunícate con el administrador.'},400);
 const {error:provisionError}=await db.rpc('fuel_provision_account',{p_user_id:data.user.id,p_name:body.name.trim(),p_email:email,p_role:body.role,p_rut:rut,p_pin:body.password,p_pending:pending});
 if(provisionError){
  const {error:cleanupError}=await db.auth.admin.deleteUser(data.user.id);
  if(cleanupError)console.error('Failed to clean up incomplete account:',data.user.id);
  return response({error:provisionError.code==='23505'?'Ya existe una cuenta para esos datos.':'No se pudo guardar la cuenta.'},400);
 }
 return pending
  ?response({ok:true,status:'pending',message:'Solicitud enviada. Tu cuenta está pendiente de aprobación del administrador.'})
  :response({ok:true});
}
function decode(text:string){if(!/^[A-Za-z0-9_-]+$/.test(text))throw Error('QR_INVALID');return Uint8Array.from(atob(text.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));}
Deno.serve(async(req:Request)=>{
 if(req.method==='OPTIONS')return new Response('ok',{headers});
 if(req.method!=='POST')return response({error:'Método no permitido'},405);
 try{
  const raw=await req.text();if(raw.length>32768)return response({error:'Solicitud demasiado extensa'},413);
  const body=JSON.parse(raw);
  const db=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
  if(body.action==='rut_login'){
   const rut=normalizeRut(body.rut);
   if(!rut||!isPin(body.password))return response({error:'Ingresa un RUT válido y una clave de cuatro dígitos.'},400);
   const {data:result,error}=await db.rpc('fuel_check_pin',{p_rut:rut,p_pin:body.password});
   if(error)return response({error:'No se pudo verificar el acceso. Intenta nuevamente.'},503);
   if(result?.status==='locked')return response({error:'Acceso bloqueado temporalmente. Intenta nuevamente en 15 minutos.'},429);
   if(result?.status!=='ok'||!result.email)return response({error:'RUT o clave incorrectos, o cuenta sin acceso habilitado.'},401);
   const {data:link,error:linkError}=await db.auth.admin.generateLink({type:'magiclink',email:result.email});
   if(linkError||link.user.id!==result.user_id)return response({error:'No se pudo iniciar sesión. Intenta nuevamente.'},503);
   const authClient=createClient(Deno.env.get('SUPABASE_URL')!,Deno.env.get('SUPABASE_ANON_KEY')!,{auth:{persistSession:false,autoRefreshToken:false}});
   const {data,error:sessionError}=await authClient.auth.verifyOtp({token_hash:link.properties.hashed_token,type:'email'});
   if(sessionError||!data.session||data.user?.id!==result.user_id)return response({error:'No se pudo iniciar sesión. Intenta nuevamente.'},503);
   return response({access_token:data.session.access_token,refresh_token:data.session.refresh_token});
  }
  if(body.action==='request_account'){
   if(raw.length>4096)return response({error:'Solicitud demasiado extensa'},413);
   const rut=normalizeRut(body.rut);
   if(typeof body.name!=='string'||body.name.trim().length<2||body.name.length>120||!isEmail(body.email)||!rut||!isPin(body.password)||!['receiver','driver'].includes(body.role))return response({error:'Completa nombre, RUT válido, correo, clave de cuatro dígitos y perfil.'},400);
   const email=body.email.trim().toLowerCase();
   const hash=async(value:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)))).map(x=>x.toString(16).padStart(2,'0')).join('');
   const {data:allowed,error:limitError}=await db.rpc('allow_fuel_account_request',{p_email_key:await hash(email),p_client_key:await hash(req.headers.get('x-forwarded-for')||req.headers.get('cf-connecting-ip')||'unknown')});
   if(limitError)throw limitError;if(allowed!==true)return response({error:'Hay demasiados intentos de registro. Espera antes de volver a solicitar acceso.'},429);
   return await provisionAccount(db,body,rut,true);
  }

  const auth=req.headers.get('authorization')||'';
  if(!auth.startsWith('Bearer '))return response({error:'Inicia sesión con conexión para sincronizar.'},401);
  const {data:identity,error:authError}=await db.auth.getUser(auth.slice(7));
  if(authError||!identity.user)return response({error:'Tu sesión venció. Inicia sesión con conexión; tus cargas siguen guardadas.'},401);
  const uid=identity.user.id;
  const {data:profile,error:profileError}=await db.from('profiles').select('*').eq('id',uid).single();
  if(profileError)throw Error('No se pudo verificar el perfil en el servidor. Comunícate con el administrador.');
  if(!profile?.active)return response({error:'Usuario inactivo'},403);
  if(body.action==='change_pin'){
   if(!isPin(body.password))return response({error:'Usa una clave de exactamente cuatro dígitos.'},400);
   const {error}=await db.rpc('fuel_set_pin',{p_user_id:uid,p_pin:body.password});
   return error?response({error:'No se pudo guardar la clave. Intenta nuevamente.'},503):response({ok:true});
  }
  if(body.action==='account_requests'||body.action==='review_account_request'){
   if(profile.role!=='admin')return response({error:'Solo administrador'},403);
   if(body.action==='account_requests'){
    const {data,error}=await db.from('fuel_account_requests').select('id,user_id,full_name,email,requested_role,status,created_at,review_note,profiles!fuel_account_requests_user_id_fkey(rut)').neq('status','approved').order('status').order('created_at').limit(500);if(error)throw error;return response({requests:data});
   }
   if(!uuid(body.id)||typeof body.approve!=='boolean'||!['receiver','driver'].includes(body.role)||typeof body.note!=='string'||body.note.length>500)throw Error('Revisión inválida');
   const {data,error}=await db.rpc('review_fuel_account_request',{p_admin_id:uid,p_request_id:body.id,p_approve:body.approve,p_role:body.role,p_note:body.note});if(error)throw error;return response(data);
  }

  if(body.action==='register_device'){
   if(profile.role!=='receiver')return response({error:'Solo receptor'},403);
   const {id,jwk}=body;
   if(!uuid(id)||jwk?.kty!=='EC'||jwk?.crv!=='P-256'||jwk?.d||!jwk.x||!jwk.y)throw Error('Clave de dispositivo inválida');
   await crypto.subtle.importKey('jwk',jwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
   const {data:existing}=await db.from('receiver_devices').select('*').eq('id',id).maybeSingle();
   if(existing){if(existing.receiver_id!==uid||existing.public_jwk.x!==jwk.x||existing.public_jwk.y!==jwk.y||!existing.active)throw Error('Dispositivo no disponible');return response({ok:true});}
   const {error}=await db.from('receiver_devices').insert({id,receiver_id:uid,public_jwk:{kty:'EC',crv:'P-256',x:jwk.x,y:jwk.y,ext:true}});if(error)throw error;
   return response({ok:true});
  }
  if(body.action==='users'||body.action==='create_user'||body.action==='update_user'){
   if(profile.role!=='admin')return response({error:'Solo administrador'},403);
   if(body.action==='users'){
    const {data,error}=await db.from('profiles').select('id,full_name,role,active,rut').eq('access_status','approved').order('full_name');if(error)throw error;return response({users:data});
   }
   if(!['admin','driver','receiver'].includes(body.role)||typeof body.name!=='string'||body.name.trim().length<2||body.name.length>120)throw Error('Nombre y perfil inválidos');
   if(body.action==='create_user'){
    const rut=normalizeRut(body.rut);
    if(!rut||!isEmail(body.email)||!isPin(body.password))return response({error:'Ingresa un RUT y correo válidos y una clave de cuatro dígitos.'},400);
    return await provisionAccount(db,body,rut,false);
   }
   if(!uuid(body.id)||typeof body.active!=='boolean')throw Error('Usuario inválido');
   const {data:targetProfile}=await db.from('profiles').select('access_status').eq('id',body.id).single();if(targetProfile?.access_status&&targetProfile.access_status!=='approved')throw Error('Aprueba o rechaza esta cuenta en Solicitudes de acceso.');
   if(body.id===uid&&(body.role!=='admin'||!body.active))throw Error('No puedes quitarte tu propio acceso de administrador');
   const {error}=await db.from('profiles').update({full_name:body.name.trim(),role:body.role,active:body.active}).eq('id',body.id);if(error)throw error;return response({ok:true});
  }
  if(body.action==='record')return response({error:'Debes escanear un QR válido del receptor para registrar la entrega.',code:'QR_REQUIRED'},400);
  if(body.action!=='claim'||!['admin','driver'].includes(profile.role))return response({error:'Acción no autorizada'},403);
  const {proof,delivery}=body;
  if(typeof proof?.qr!=='string'||proof.qr.length>2500||!delivery||!uuid(delivery.id))throw Error('QR_INVALID');
  const parts=proof.qr.split('.');if(parts.length!==3||parts[0]!=='GBBR1')throw Error('QR_INVALID');
  const payload=JSON.parse(new TextDecoder().decode(decode(parts[1])));
  if(payload.v!==1||!uuid(payload.n)||!uuid(payload.r)||!uuid(payload.d)||!Number.isSafeInteger(payload.t))throw Error('QR_INVALID');
  const {data:device}=await db.from('receiver_devices').select('public_jwk,receiver_id,active').eq('id',payload.d).single();
  if(!device?.active||device.receiver_id!==payload.r)throw Error('Receptor o dispositivo inactivo');
  const key=await crypto.subtle.importKey('jwk',device.public_jwk,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode(parts[2]),new TextEncoder().encode(parts[1])))throw Error('QR_INVALID_SIGNATURE');
  const scanned=Date.parse(proof.scanned_at);if(!Number.isFinite(scanned)||scanned<payload.t-300000||scanned>payload.t+86400000||scanned>Date.now()+300000)throw Error('QR_EXPIRED');
  const clean={id:delivery.id,truck_id:delivery.truck_id,equipment_id:delivery.equipment_id||null,other_equipment:delivery.other_equipment||null,liters:Number(delivery.liters),shift:delivery.shift,delivered_at:delivery.delivered_at,notes:delivery.notes||''};
  const {data,error}=await db.rpc('claim_receiver_qr',{p_driver_id:uid,p_device_id:payload.d,p_receiver_id:payload.r,p_token_id:payload.n,p_issued_at:new Date(payload.t).toISOString(),p_scanned_at:proof.scanned_at,p_delivery:clean});
  if(error){if(error.code==='23505'||error.message.includes('QR_ALREADY_USED')){const {error:auditError}=await db.from('receiver_qr_conflicts').upsert({token_id:payload.n,attempted_delivery_id:delivery.id,driver_id:uid,attempted_delivery:clean,reason:'QR_ALREADY_USED'},{onConflict:'token_id,attempted_delivery_id',ignoreDuplicates:true});if(auditError)throw auditError;return response({error:'Este QR ya fue utilizado en otra carga. Revisión del administrador requerida.',code:'QR_ALREADY_USED'},409);}throw error;}
  return response({ok:true,result:data});
 }catch(e){return response({error:e instanceof Error?e.message:String((e as any)?.message||'No se pudo completar la operación')},400);}
});
