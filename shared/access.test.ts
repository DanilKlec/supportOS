import {afterEach,describe,expect,it} from 'vitest';
import {aiInterfaceEnabled,can,canAccessPage,canTrain,routePermission,setAIInterface} from './access.js';
it('uses effective database permissions and never infers access from a role label',()=>{
 expect(can('creator','technical')).toBe(false);
 expect(can({status:'active',permissions:['technical']},'technical')).toBe(true);
 expect(can({status:'disabled',permissions:['technical']},'technical')).toBe(false);
 expect(can(undefined,'work')).toBe(false);
 expect(routePermission('/settings/ai/')).toBe('technical');
 expect(routePermission('/bonuses')).toBe('bonuses.read');
 expect(routePermission('/bonus-catalog')).toBe('bonuses.read');
 expect(routePermission('/inbox')).toBe('chats.use');
 expect(routePermission('/mail')).toBe('mail.use');
 expect(routePermission('/tickets')).toBe('tickets.use');
 expect(routePermission('/project-emails')).toBe('projects.read');
});

it('blocks every QC entry for support while retaining working references',()=>{
 const support={status:'active',permissions:['work','binds.read','projects.read','bonuses.read']};
 for(const [path,hash] of [['/content',''],['/health',''],['/shared-binds',''],['/shared-binds','proposals'],['/admin','qc'],['/project-emails','content'],['/bonuses','content'],['/bonuses','content-calculator'],['/bonus-tools','content-calculator']]) {
  expect(canAccessPage(support,path,hash),`${path}#${hash}`).toBe(false);
  expect(canAccessPage({...support,permissions:[...support.permissions,'knowledge.write']},path,hash),`${path}#${hash}`).toBe(true);
 }
 for(const [path,hash] of [['/',''],['/project-emails',''],['/bonuses',''],['/bonuses','calculator']]) expect(canAccessPage(support,path,hash)).toBe(true);
 expect(canAccessPage(support,'/content/','#')).toBe(false);
});

it('allows employees to reach their personal archive without access to the shared knowledge editor',()=>{
 const support={status:'active',permissions:['binds.read']};
 expect(canAccessPage(support,'/archive')).toBe(true);
 expect(canAccessPage({...support,status:'disabled'},'/archive')).toBe(false);
 expect(canAccessPage({status:'active',permissions:[]},'/archive')).toBe(false);
});

describe("hidden AI interface", () => {
	const everything = {
		status: "active",
		permissions: [
			"work",
			"tools",
			"binds.read",
			"composer.use",
			"translator.use",
			"ai.train",
			"ai.rules",
			"users.manage",
			"technical",
		],
	};
	afterEach(() => setAIInterface(true));

	it("denies AI permissions and pages only while switched off", () => {
		setAIInterface(false);
		expect(aiInterfaceEnabled()).toBe(false);
		for (const permission of ["composer.use", "translator.use", "ai.train"] as const)
			expect(can(everything, permission)).toBe(false);
		expect(canTrain(everything)).toBe(false);
		for (const [path, hash] of [
			["/assistant", ""],
			["/translator", ""],
			["/ai/knowledge", ""],
			["/settings/ai", ""],
			["/admin", "ai"],
			["/admin", "knowledge"],
			["/admin", "integrations-ai"],
			["/binds", "composer-answer"],
		])
			expect(canAccessPage(everything, path, hash)).toBe(false);
		// Everything else is unchanged.
		expect(can(everything, "tools")).toBe(true);
		expect(canAccessPage(everything, "/binds")).toBe(true);
		expect(canAccessPage(everything, "/admin", "users")).toBe(true);
		expect(canAccessPage(everything, "/admin", "integrations")).toBe(true);
		expect(canAccessPage(everything, "/sports-betting")).toBe(true);

		setAIInterface(true);
		expect(can(everything, "composer.use")).toBe(true);
		expect(canAccessPage(everything, "/admin", "knowledge")).toBe(true);
	});
});
it('opens employee profiles to anyone at work; the server limits what they see',()=>{
 expect(routePermission('/people/11111111-1111-4111-8111-111111111111')).toBe('work');
 expect(canAccessPage({status:'active',permissions:['work']},'/people/x')).toBe(true);
 expect(canAccessPage({status:'active',permissions:['users.manage']},'/people/x')).toBe(true);
 expect(canAccessPage({status:'active',permissions:['binds.read']},'/people/x')).toBe(false);
});
