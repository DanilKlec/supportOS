import { createFileRoute } from "@tanstack/react-router";
import { StaffProfilePage } from "@/features/accounts/StaffProfilePage";

export const Route = createFileRoute("/people/$userId")({
	component: PeoplePage,
});

function PeoplePage() {
	const { userId } = Route.useParams();
	return <StaffProfilePage key={userId} userId={userId} />;
}
