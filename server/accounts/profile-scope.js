import {can} from '../../shared/access.js';
import {chatCapabilities} from '../../shared/chatwoot-access.js';

/**
 * What a viewer may see in an employee profile. Anyone with work access sees
 * their own profile; team leads and administrators see other profiles. Each
 * section is limited by the viewer's own permissions: mail figures cover only
 * the mailboxes the viewer can open (so a VIP mailbox stays hidden from those
 * without access), tickets only the queues the viewer works in.
 * Returns null when the profile is closed to the viewer.
 */
export function profileScope(access,self) {
 const manage=can(access,'users.manage');
 const lead=manage||can(access,'roles.manage')||can(access,'monitor.read')||can(access,'chats.manage')||can(access,'chats.quality')||can(access,'mail.manage')||can(access,'tickets.manage');
 if(self?!(can(access,'work')||manage):!lead)return null;
 const mail=can(access,'mail.manage')?'all':can(access,'mail.use')?'own':'none';
 const tickets=can(access,'tickets.manage')?'all':can(access,'tickets.use')?'teams':'none';
 const chats=self?can(access,'chats.use'):chatCapabilities(access).supervise;
 const binds=self||can(access,'binds.manage');
 const accessView=self||manage||can(access,'roles.manage');
 const data={mail,tickets,binds,audit:manage,logins:manage||self};
 const sections=[
  'overview',
  ...(chats?['chats']:[]),
  ...(mail!=='none'?['mail']:[]),
  ...(tickets!=='none'?['tickets']:[]),
  'activity',
  ...(accessView?['access']:[]),
  ...(manage&&!self?['security']:[]),
  ...(can(access,'binds.manage')&&!self?['binds']:[]),
 ];
 return {manage,chats,access:accessView,data,sections};
}
