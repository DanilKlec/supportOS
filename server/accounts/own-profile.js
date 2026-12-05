import {createClient} from '@supabase/supabase-js';
import {randomUUID} from 'node:crypto';
import {config,db} from '../supabase-rest.js';

const fail=(message,status=400)=>Object.assign(new Error(message),{status});
export const AVATAR_LIMIT=256*1024;
const formats={webp:[0x52,0x49,0x46,0x46],png:[0x89,0x50,0x4e,0x47],jpeg:[0xff,0xd8,0xff]};

/** Decodes a small avatar image sent as a data URL and checks that its bytes match the declared type. */
export function decodeAvatar(value) {
 const match=typeof value==='string'&&/^data:image\/(webp|png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(value);
 if(!match)throw fail('Загрузите изображение в формате WebP, PNG или JPEG');
 const bytes=Buffer.from(match[2],'base64');
 if(!bytes.length||bytes.length>AVATAR_LIMIT)throw fail('Аватар должен быть не больше 256 КБ');
 const signature=formats[match[1]];
 if(!signature.every((byte,i)=>bytes[i]===byte)||(match[1]==='webp'&&bytes.subarray(8,12).toString('latin1')!=='WEBP'))
  throw fail('Файл не похож на изображение');
 return {bytes,ext:match[1]};
}

function storage(env) {
 const resolved=config(env);
 return createClient(resolved.SUPABASE_URL,resolved.SUPABASE_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}}).storage.from('avatars');
}

/**
 * Changes the signed-in user's own name and avatar. "avatar" is a data URL to
 * replace the picture, null to remove it, or absent to keep it.
 */
export async function updateOwnProfile(env,actor,body) {
 if(!body||typeof body!=='object')throw fail('Некорректные данные профиля');
 const payload={};
 if('display_name' in body){
  if(typeof body.display_name!=='string'||!body.display_name.trim()||body.display_name.trim().length>120)throw fail('Имя должно содержать от 1 до 120 символов');
  payload.display_name=body.display_name.trim();
 }
 let uploaded=null;
 if('avatar' in body){
  if(body.avatar===null)payload.avatar=null;
  else{
   const {bytes,ext}=decodeAvatar(body.avatar);
   uploaded=`${actor.id}/${randomUUID()}.${ext}`;
   const {error}=await storage(env).upload(uploaded,bytes,{contentType:`image/${ext}`,upsert:false,cacheControl:'31536000'});
   if(error)throw fail('Не удалось загрузить аватар. Повторите попытку.',502);
   payload.avatar=uploaded;
  }
 }
 if(!Object.keys(payload).length)throw fail('Нет изменений');
 let result;
 try{result=await db(env,'rpc/supportos_update_own_profile',{subject:actor.id,payload});}
 catch(error){
  if(uploaded)await storage(env).remove([uploaded]).catch(()=>{});
  throw error;
 }
 if(result?.previous_avatar)await storage(env).remove([result.previous_avatar]).catch(()=>{});
 return {display_name:result?.display_name??null,avatar_path:result?.avatar_path??null};
}
