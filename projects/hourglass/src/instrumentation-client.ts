// Runs in the browser before React hydrates, so no action or page read of a page leaves without naming its workspace.
import { sendShownWorkspace } from "@/lib/shown-workspace";

sendShownWorkspace();
