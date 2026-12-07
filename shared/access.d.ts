export type Role = 'support'|'shift'|'admin'|'qc'|'creator'|'pending';
export type Permission = 'work'|'binds.read'|'binds.manage'|'projects.read'|'projects.write'|'bonuses.read'|'bonuses.write'|'tools'|'translator.use'|'composer.use'|'ai.rules'|'ai.playground'|'ai.tests'|'ai.publish'|'monitor.read'|'knowledge.write'|'ai.train'|'users.manage'|'roles.manage'|'technical'|'chats.use'|'chats.manage'|'chats.quality'|'mail.use'|'mail.manage'|'mail.folders.manage'|'tickets.use'|'tickets.manage'|'tickets.delete'|'team.notices'|'team.stats';
export interface Access {status:'active'|'disabled'|'pending';roles:{id:string;name:string}[];permissions:string[];version:number;display_name:string;avatar_path?:string|null;overrides?:{grant:string[];deny:string[]};}
export const roles: Exclude<Role,'pending'>[];
export const roleLabels: Record<Role,string>;
export function normalizeRole(value:unknown): Role;
export function can(access:unknown,permission:Permission):boolean;
export function canAdmin(access:unknown):boolean;
export function canTrain(access:unknown):boolean;
export const adminPermissions: Record<string,Permission>;
export function routePermission(path:string,hash?:string):Permission;
export function canAccessPage(access:unknown,path:string,hash?:string):boolean;
export const qcPermissions: Record<string,Permission>;
export function setAIInterface(enabled:boolean):void;
export function aiInterfaceEnabled():boolean;
export function isAIPermission(permission:unknown):boolean;
export function isAIPage(path:string,hash?:string):boolean;
