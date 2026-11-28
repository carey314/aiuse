// The desk's addresses. Its pages come after the visual direction is chosen; its API is under /api/desk and /api/intake.
import { defineModule } from "@aihot/contracts/modules";

export default defineModule({
  name: "desk",
  apiPaths: [/^\/api\/desk\//, /^\/api\/intake\//],
});
