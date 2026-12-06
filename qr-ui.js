window.GBBReceiverUI=(()=>{'use strict';
const $=id=>document.getElementById(id);let ctx,stream,timer,refilling=false,proof={truck:null,equipment:null};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const enc=s=>btoa(unescape(encodeURIComponent(s))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
const dec=s=>decodeURIComponent(escape(atob(s.replace(/-/g,'+').replace(/_/g,'/'))));
function make(type,x){if(!x?.id||!x?.code)throw Error('Selecciona un activo válido.');return 'GBBF1.'+type+'.'+x.id+'.'+enc(x.code)}
function parse(raw){const p=String(raw||'').trim().split('.');if(p.length!==4||p[0]!=='GBBF1'||!['T','E'].includes(p[1])||!/^[0-9a-f-]{36}$/i.test(p[2]))throw Error('Este QR no pertenece al sistema de combustible.');return{type:p[1],id:p[2],code:dec(p[3])}}
function refillEquipment(truck){
 return ctx.equipment().find(e=>e.active&&e.category==='CAMIÓN COMBUSTIBLE'&&e.code===truck?.code);
}
function state(){
 const truck=proof.truck?'✓ '+proof.truck.code:'Pendiente';
 const equipment=proof.equipment?'✓ '+proof.equipment.code:'Pendiente';
 $('qrStatus').textContent=refilling?'Camión petrolero: '+truck:'Camión surtidor: '+truck+' · Equipo receptor: '+equipment;
 $('save').disabled=!getProof();
}
function stop(){clearTimeout(timer);timer=null;if(stream)stream.getTracks().forEach(t=>t.stop());stream=null;if($('qrVideo'))$('qrVideo').srcObject=null}
function close(){stop();$('qrScanner').classList.add('hidden')}
function accept(raw){
 const q=parse(raw);
 if(refilling){
  if(q.type!=='T')throw Error('Escanea el QR de surtidor del camión petrolero.');
  const truck=ctx.trucks().find(t=>t.active&&t.id===q.id);
  const equipment=refillEquipment(truck);
  if(!equipment)throw Error('El camión debe estar activo como surtidor y como equipo de tipo Camión Combustible.');
  proof={truck,equipment};
 }else{
  const list=q.type==='T'?ctx.trucks():ctx.equipment();
  const item=list.find(x=>x.active&&x.id===q.id&&x.code===q.code);
  if(!item)throw Error(q.type==='T'?'Camión no activo o catálogo desactualizado.':'Equipo no activo o catálogo desactualizado.');
  proof[q.type==='T'?'truck':'equipment']=item;
 }
 state();
 close();
}
async function scan(){stop();$('qrScanner').classList.remove('hidden');$('scanError').textContent='';$('qrScanHelp').textContent=$('qrInstructions').textContent;$('qrPaste').value='';$('qrImage').value='';try{stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});const v=$('qrVideo');v.srcObject=stream;await v.play();const c=document.createElement('canvas'),p=c.getContext('2d',{willReadFrequently:true});const tick=()=>{if(!stream)return;if(v.readyState>=2){const s=Math.min(1,800/v.videoWidth);c.width=Math.floor(v.videoWidth*s);c.height=Math.floor(v.videoHeight*s);p.drawImage(v,0,0,c.width,c.height);const d=p.getImageData(0,0,c.width,c.height),code=jsQR(d.data,d.width,d.height,{inversionAttempts:'dontInvert'});if(code){try{accept(code.data);return}catch(e){$('scanError').textContent=e.message}}}timer=setTimeout(tick,250)};tick()}catch(e){$('scanError').textContent=e.name==='NotAllowedError'?'Permite el uso de la cámara o selecciona una foto del QR.':e.message;stop()}}
async function image(file){if(!file)return;stop();try{const img=await createImageBitmap(file),c=document.createElement('canvas'),s=Math.min(1,1600/Math.max(img.width,img.height));c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);const p=c.getContext('2d');p.drawImage(img,0,0,c.width,c.height);img.close();const d=p.getImageData(0,0,c.width,c.height),code=jsQR(d.data,d.width,d.height);if(!code)throw Error('No se encontró un QR legible.');accept(code.data)}catch(e){$('scanError').textContent=e.message}}
function operationUI(){
 if($('assetQRCard'))return;
 ['truck','category','equipment','other','receiver'].forEach(id=>{
  const field=$(id);
  if(field){
   field.classList.add('hidden');
   field.previousElementSibling?.classList.add('hidden');
  }
 });
 const card=document.createElement('div');
 card.id='assetQRCard';
 card.className='qr-card';
 card.innerHTML='<label for="fuelOperation">Tipo de carga</label><select id="fuelOperation"><option value="delivery">Entrega a equipo</option><option value="refill">Carga a camión petrolero</option></select><div id="refillSourceFields" class="hidden"><label for="refillSource">Punto de abastecimiento</label><input id="refillSource" maxlength="120" placeholder="Ej. Surtidor fijo o bodega"></div><h2>Validación por QR</h2><p id="qrInstructions"></p><button id="scanAssetQR" type="button">Escanear QR</button><button id="clearAssetQR" type="button" class="secondary">Reiniciar lectura</button><p id="qrStatus" role="status"></p>';
 $('notes').after(card);
 $('fuelOperation').onchange=()=>{
  refilling=$('fuelOperation').value==='refill';
  $('refillSourceFields').classList.toggle('hidden',!refilling);
  $('qrInstructions').textContent=refilling
   ?'Escanea una sola vez el QR de surtidor del camión que recibe combustible.'
   :'Escanea el QR del camión surtidor y el del equipo receptor.';
  clear();
 };
 $('scanAssetQR').onclick=scan;
 $('clearAssetQR').onclick=clear;
 $('fuelOperation').onchange();
}
function adminList(){const type=$('adminQRType').value,list=type==='T'?ctx.trucks():ctx.equipment();$('adminQRAsset').innerHTML=list.map(x=>'<option value="'+esc(x.id)+'">'+esc(x.code)+'</option>').join('');$('adminQRPreview').classList.add('hidden');$('printAssetQR').classList.add('hidden')}
function adminUI(){if($('assetQRAdmin'))return;const s=document.createElement('section');s.id='assetQRAdmin';s.innerHTML='<h2>QR de activos</h2><p>Genera e imprime un QR permanente para cada camión surtidor y equipo receptor.</p><label>Tipo de QR</label><select id="adminQRType"><option value="T">Camión surtidor</option><option value="E">Equipo receptor</option></select><label>Activo</label><select id="adminQRAsset"></select><button id="generateAssetQR" type="button">Generar QR</button><div id="adminQRPreview" class="qr-code hidden"></div><button id="printAssetQR" type="button" class="secondary hidden">Imprimir QR</button>';$('admin').prepend(s);$('adminQRType').onchange=adminList;$('generateAssetQR').onclick=()=>{const type=$('adminQRType').value,list=type==='T'?ctx.trucks():ctx.equipment(),item=list.find(x=>x.id===$('adminQRAsset').value);const qr=qrcode(0,'M');qr.addData(make(type,item));qr.make();$('adminQRPreview').innerHTML='<div style="color:#111;text-align:center;font-weight:900">'+esc(type==='T'?'CAMIÓN SURTIDOR':'EQUIPO RECEPTOR')+' · '+esc(item.code)+'</div>'+qr.createSvgTag({cellSize:5,margin:4,scalable:true});$('adminQRPreview').classList.remove('hidden');$('printAssetQR').classList.remove('hidden')};$('printAssetQR').onclick=()=>window.print();adminList()}
async function init(c){ctx=c;proof={truck:null,equipment:null};if(!$('qrScanner')){const s=document.createElement('div');s.id='qrScanner';s.className='confirm-overlay hidden';s.innerHTML='<div class="confirm-card qr-scanner"><h2>Leer QR</h2><p id="qrScanHelp"></p><video id="qrVideo" playsinline muted></video><label>Seleccionar foto</label><input id="qrImage" type="file" accept="image/*"><label>Pegar código</label><textarea id="qrPaste" rows="2"></textarea><button id="readQRPaste" type="button">Leer código</button><p id="scanError"></p><button id="closeQRScanner" type="button" class="secondary">Cerrar</button></div>';document.body.appendChild(s);$('closeQRScanner').onclick=close;$('qrImage').onchange=e=>image(e.target.files[0]);$('readQRPaste').onclick=()=>{try{accept($('qrPaste').value)}catch(e){$('scanError').textContent=e.message}}}operationUI();state();if(ctx.profile.role==='admin')adminUI()}
function getProof(){return proof.truck&&proof.equipment?{truck_id:proof.truck.id,truck_code:proof.truck.code,equipment_id:proof.equipment.id,equipment_code:proof.equipment.code,refill:refilling}:null}
function clear(){proof={truck:null,equipment:null};state()}
async function sync(item){
 const row={...item,truck_id:item._assetProof.truck_id,equipment_id:item._assetProof.equipment_id,validation_method:'asset_qr',receipt_status:'not_requested'};
 delete row._assetProof;
 delete row._syncConflict;
 const {error}=await ctx.db.from('fuel_deliveries').insert(row);
 if(!error)return;
 if(row.refill_source&&error.code==='23505'){
  const existing=await ctx.db.from('fuel_deliveries').select('id').eq('id',row.id).eq('driver_id',row.driver_id).maybeSingle();
  if(!existing.error&&existing.data)return;
 }
 throw error;
}
return{init,getProof,clear,sync,refresh:async()=>{},loadUsers:async()=>{}};
})();