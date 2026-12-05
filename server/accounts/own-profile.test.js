import { beforeEach, expect, it, vi } from 'vitest';
const mock=vi.hoisted(()=>({db:vi.fn(),upload:vi.fn(),remove:vi.fn()}));
vi.mock('../supabase-rest.js',()=>({config:()=>({SUPABASE_URL:'https://db.example',SUPABASE_SERVICE_ROLE_KEY:'key'}),db:mock.db}));
vi.mock('@supabase/supabase-js',()=>({createClient:()=>({storage:{from:()=>({upload:mock.upload,remove:mock.remove})}})}));
import { decodeAvatar, updateOwnProfile } from './own-profile.js';

const actor={id:'11111111-1111-4111-8111-111111111111'};
const png='data:image/png;base64,'+Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a,1,2,3]).toString('base64');
beforeEach(()=>{vi.clearAllMocks();mock.upload.mockResolvedValue({error:null});mock.remove.mockResolvedValue({error:null});});

it('checks that avatar bytes match the declared image type and size',()=>{
 expect(decodeAvatar(png).ext).toBe('png');
 expect(()=>decodeAvatar('data:image/png;base64,'+Buffer.from('<svg/>').toString('base64'))).toThrow('не похож');
 expect(()=>decodeAvatar('data:image/svg+xml;base64,PHN2Zy8+')).toThrow('WebP, PNG или JPEG');
 expect(()=>decodeAvatar('data:image/png;base64,'+Buffer.alloc(300*1024,0x89).toString('base64'))).toThrow('256 КБ');
});

it('uploads a new avatar under the user id, saves it and removes the previous file',async()=>{
 mock.db.mockResolvedValue({display_name:'Анна',avatar_path:'x',previous_avatar:`${actor.id}/old.png`});
 const result=await updateOwnProfile({},actor,{display_name:'  Анна ',avatar:png});
 const path=mock.upload.mock.calls[0][0];
 expect(path).toMatch(new RegExp(`^${actor.id}/[0-9a-f-]{36}\\.png$`));
 expect(mock.db).toHaveBeenCalledWith({},'rpc/supportos_update_own_profile',{subject:actor.id,payload:{display_name:'Анна',avatar:path}});
 expect(mock.remove).toHaveBeenCalledWith([`${actor.id}/old.png`]);
 expect(result).toEqual({display_name:'Анна',avatar_path:'x'});
});

it('removes the uploaded file when saving fails, and rejects empty names',async()=>{
 mock.db.mockRejectedValue(new Error('db down'));
 await expect(updateOwnProfile({},actor,{avatar:png})).rejects.toThrow('db down');
 expect(mock.remove).toHaveBeenCalledWith([mock.upload.mock.calls[0][0]]);
 await expect(updateOwnProfile({},actor,{display_name:'   '})).rejects.toThrow('от 1 до 120');
 await expect(updateOwnProfile({},actor,{})).rejects.toThrow('Нет изменений');
});

it('removes the avatar without uploading anything',async()=>{
 mock.db.mockResolvedValue({display_name:'Анна',avatar_path:null,previous_avatar:null});
 await updateOwnProfile({},actor,{avatar:null});
 expect(mock.upload).not.toHaveBeenCalled();
 expect(mock.db).toHaveBeenCalledWith({},'rpc/supportos_update_own_profile',{subject:actor.id,payload:{avatar:null}});
});
