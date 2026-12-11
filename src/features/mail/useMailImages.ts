import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { mailService } from "@/services/mail.service";
import { useAuthStore } from "@/store/auth.store";

/**
 * Whether images in received letters are shown. On by default, like Gmail;
 * an agent's own choice is saved on the server and follows them to any device.
 */
export function useMailImages(): [boolean, (show: boolean) => void] {
	const userId = useAuthStore((s) => s.session?.user.id);
	const client = useQueryClient();
	const key = ["mail", "settings", userId];
	const settings = useQuery({
		queryKey: key,
		queryFn: ({ signal }) => mailService.settings(signal),
		enabled: Boolean(userId),
		staleTime: Number.POSITIVE_INFINITY,
		retry: false,
	});
	const save = useMutation({
		meta: { actionFeedback: "error" },
		mutationFn: (showImages: boolean) =>
			mailService.saveSettings({ showImages }),
		onMutate: (showImages) => {
			const previous = client.getQueryData(key);
			client.setQueryData(key, { showImages });
			return { previous };
		},
		onError: (_error, _value, context) =>
			client.setQueryData(key, context?.previous),
	});
	// Until the saved choice arrives nothing is loaded, so an agent who turned images off never sees them flash in.
	const shown = settings.isPending
		? false
		: (settings.data?.showImages ?? true);
	return [shown, (show) => save.mutate(show)];
}
