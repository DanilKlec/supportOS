export const roles = ['support','shift','admin','qc','creator'];
export const roleLabels = {support:'Support',shift:'Shift',admin:'Admin',qc:'QC',creator:'Creator',pending:'Без доступа'};
export function normalizeRole(value) {
 const role=typeof value==='string'?value.toLowerCase():'';
 return roles.includes(role)?role:({user:'support',supervisor:'shift'}[role] ?? 'pending');
}
// The AI interface can be switched off in the browser without touching roles,
// stored permissions or the server: hidden permissions and pages read as denied.
// The server never calls setAIInterface, so its checks are unchanged.
let aiInterface=true;
export function setAIInterface(enabled) { aiInterface=Boolean(enabled); }
export function aiInterfaceEnabled() { return aiInterface; }
export function isAIPermission(permission) { return typeof permission==='string'&&(permission.startsWith('ai.')||permission==='composer.use'||permission==='translator.use'); }
const aiAdminSections=new Set(['ai','knowledge','rules','projects','glossary','playground','tests','feedback','models','learning','usage','logs','integrations-ai','integrations-translator']);
const aiQcSections=new Set(['knowledge','rules','glossary','playground','tests','instructions']);
export function isAIPage(path, hash='') {
 path=path.replace(/\/+$/,'')||'/';hash=hash.replace(/^#/,'');
 if(path==='/admin')return aiAdminSections.has(hash);
 if(path==='/qc')return aiQcSections.has(hash);
 if(['/assistant','/translator','/settings/ai','/settings/translator'].includes(path)||path.startsWith('/ai/'))return true;
 return ['/','/binds'].includes(path)&&hash.startsWith('composer');
}
export function can(access, permission) {
 if(!aiInterface&&isAIPermission(permission))return false;
 return access?.status==='active' && Array.isArray(access.permissions) && access.permissions.includes(permission);
}
export function canTrain(access) { return ['ai.train','ai.rules','ai.playground','ai.tests','ai.publish'].some(permission=>can(access,permission)); }
export function canAdmin(access) { return ['users.manage','roles.manage','technical'].some(permission=>can(access,permission)); }
export const adminPermissions = {overview:'users.manage',users:'users.manage',roles:'roles.manage',teams:'users.manage','ticket-catalog':'tickets.manage',zammad:'tickets.manage',mailboxes:'users.manage','invitation-template':'users.manage',audit:'users.manage',logins:'users.manage',knowledge:'ai.train',rules:'ai.rules',projects:'ai.train',glossary:'ai.train',playground:'ai.playground',tests:'ai.tests',feedback:'ai.train',access:'users.manage','platform-projects':'technical',integrations:'technical','integrations-settings':'technical','integrations-ai':'technical','integrations-translator':'technical',jobs:'technical','system-health':'technical',ai:'technical',models:'technical',learning:'technical',usage:'technical',logs:'technical',flags:'technical'};
export const qcPermissions={binds:'knowledge.write',emails:'projects.read',bonuses:'bonuses.read',calculator:'bonuses.write',problems:'knowledge.write',outdated:'knowledge.write',overview:'knowledge.write',inbox:'knowledge.write',candidates:'knowledge.write',proposals:'knowledge.write',materials:'knowledge.write',gaps:'knowledge.write',conflicts:'knowledge.write',duplicates:'knowledge.write',languages:'knowledge.write',reviews:'knowledge.write',trends:'knowledge.write',history:'knowledge.write'};
export function routePermission(path, hash='') {
 path=path.replace(/\/+$/,'')||'/';
 hash=hash.replace(/^#/,'');if(path==='/qc'||path==='/admin'&&hash.startsWith('mailboxes?'))hash=hash.split('?')[0];
 if(path==='/inbox')return 'chats.use';
 if(path==='/mail')return 'mail.use';
 if(path==='/tickets'||path==='/zammad')return 'tickets.use';
 if(path==='/qc')return qcPermissions[hash||'overview']??'knowledge.write';
 if(path==='/admin')return adminPermissions[hash] ?? (hash==='qc'?'knowledge.write':['integrations','system'].includes(hash)?'technical':'work');
 if(path==='/settings'&&hash.startsWith('integrations'))return 'technical';
 if(path==='/settings'&&hash==='data')return 'binds.read';
 if(path==='/assistant'||['/','/binds'].includes(path)&&hash.startsWith('composer'))return hash==='composer-translate'?'translator.use':'composer.use';
 if(path==='/ai/assistant')return 'composer.use';
 if(['/settings/ai','/settings/translator'].includes(path)) return 'technical';
 if(path==='/ai/knowledge') return 'ai.train';
 if(path==='/translator'||path==='/ai/translator')return 'translator.use';
 if(path==='/settings/users'||path.startsWith('/settings/users/')) return 'users.manage';
 if(path==='/import/google-sheets'||path.startsWith('/import/google-sheets/')) return 'knowledge.write';
 if(path==='/productivity')return 'team.stats';
 if(path==='/work')return 'work';
 if(path.startsWith('/people/'))return 'work';
 if(path==='/health')return 'knowledge.write';
 if(path==='/archive')return 'binds.read';
 if(path==='/content')return 'knowledge.write';
 if(path==='/shared-binds')return 'knowledge.write';
 if(path==='/'&&hash.startsWith('bind='))return 'binds.read';
 if(['/binds','/favorites','/recent'].includes(path))return 'binds.read';
 if(path==='/project-emails')return 'projects.read';
 if(['/bonuses','/bonus-tools','/bonus-catalog'].includes(path))return 'bonuses.read';
 return ['/','/manual','/settings','/login'].includes(path)?'work':'tools';
}
// UI and direct-link gates share the same effective-permission checks.
export function canAccessPage(access, path, hash='') {
 if(!aiInterface&&isAIPage(path,hash))return false;
 path=path.replace(/\/+$/,'')||'/';hash=hash.replace(/^#/,'');if(path==='/qc'||path==='/admin'&&hash.startsWith('mailboxes?'))hash=hash.split('?')[0];
 if(path==='/qc') {
 const leaves=['overview','inbox','binds','history'];
 if(!hash)return leaves.some(id=>can(access,qcPermissions[id]));
 if(hash==='emails'||hash==='bonuses')return can(access,'knowledge.write')&&can(access,qcPermissions[hash]);
 if(hash==='calculator')return can(access,'knowledge.write')&&can(access,'bonuses.read')&&can(access,qcPermissions[hash]);
 if(hash==='materials')return can(access,'knowledge.write');
 return Object.hasOwn(qcPermissions,hash)&&can(access,qcPermissions[hash]);
 }
 if(path==='/admin'&&!hash)return canAdmin(access);
 if(path==='/admin'&&hash&&!Object.hasOwn(adminPermissions,hash)&&!['qc','integrations','system'].includes(hash))return false;
 if(['/project-emails','/bonuses','/bonus-tools'].includes(path)&&['content','content-calculator'].includes(hash))return can(access,'knowledge.write')&&can(access,routePermission(path));
 // One queue of the person's chats, letters and tickets: any of the three channels opens it.
 if(path==='/work')return ['tickets.use','chats.use','mail.use'].some(id=>can(access,id));
 // Employee profiles: the server decides which profile and which sections.
 if(path.startsWith('/people/'))return can(access,'work')||can(access,'users.manage');
 if(path==='/assistant'||['/','/binds'].includes(path)&&hash.startsWith('composer'))return can(access,'binds.read')&&can(access,'composer.use')&&(hash!=='composer-translate'||can(access,'translator.use'));
 if(['/translator','/ai/translator'].includes(path))return can(access,'binds.read')&&can(access,'composer.use')&&can(access,'translator.use');
 if(path==='/ai/assistant')return can(access,'binds.read')&&can(access,'composer.use');
 if(['/project-emails','/bonuses','/bonus-tools'].includes(path)&&hash.includes('manage'))return can(access,routePermission(path))&&can(access,path==='/project-emails'?'projects.write':'bonuses.write');
 return can(access,routePermission(path,hash));
}
