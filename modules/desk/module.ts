// The desk's addresses: its pages under /desk (signed-in only, in their own frame), its API under /api/desk
// and Grok Bot's under /api/intake.
import { defineModule } from "@aihot/contracts/modules";

export default defineModule({
  name: "desk",
  pages: [
    {
      layout: "web/layout.tsx",
      id: "desk-layout",
      pages: [
        { path: "desk", file: "web/today.tsx", id: "desk-today" },
        { path: "desk/ideas", file: "web/ideas.tsx", id: "desk-ideas" },
        { path: "desk/bloggers", file: "web/bloggers.tsx", id: "desk-bloggers" },
      ],
    },
  ],
  apiPaths: [/^\/api\/desk\//, /^\/api\/intake\//],
});
