import { AuthConnectionScreen } from "@/features/auth/AuthConnectionScreen";
import { AuthenticatorGate } from "@/features/auth/AuthenticatorGate";
import { PasswordForm } from "@/features/auth/PasswordForm";
import { PendingApproval } from "@/features/auth/PendingApproval";
import { supabaseService } from "@/services/supabase.service";

type Screen =
	| { type: "mfa"; sessionId: string }
	| { type: "connection"; error?: string }
	| { type: "password"; invitation: boolean }
	| { type: "pending" };

export default function AuthenticationScreens(screen: Screen) {
	switch (screen.type) {
		case "mfa":
			return <AuthenticatorGate key={screen.sessionId} />;
		case "connection":
			return (
				<AuthConnectionScreen
					error={screen.error}
					onRetry={() => supabaseService.refreshIdentity()}
					onSignOut={() => supabaseService.signOut()}
				/>
			);
		case "password":
			return <PasswordForm invitation={screen.invitation} />;
		case "pending":
			return <PendingApproval />;
	}
}
