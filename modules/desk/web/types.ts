// What the desk's API answers, as the pages read it. The pages never import the backend.
import { L, type Phrase } from "@aihot/web/lib/i18n";

export type Slot = "am" | "pm";
export type CardState = "processing" | "selected" | "not_selected" | "failed";
export type Status = "idea" | "evaluating" | "doing" | "done" | "shelved";

export interface Person { id: number; name: string; departmentId: string | null; contact: string | null; note: string | null; account: string | null; active: boolean }
export interface Department { id: string; name: string; sort: number; active: boolean }

export interface DeskMeta {
  me: { name: string; person: Person | null };
  departments: Department[];
  people: Person[];
  statuses: Array<{ key: Status; label: string; next: Status[] }>;
  windows: Record<Slot, { label: string; at: string; dueBy: string; hours: number }>;
}

export interface CardView {
  id: number;
  slot: Slot;
  runDate: string;
  url: string;
  quotedUrl: string | null;
  author: string | null;
  publishedAt: string | null;
  receivedAt: string;
  title: string;
  summary: string | null;
  reason: string | null;
  voices: number;
  what: string | null;
  problem: string | null;
  borrow: string | null;
  category: string | null;
  score: number | null;
  storyId: number | null;
  state: CardState;
  departments: Array<{ id: string; name: string; note: string | null }>;
  departmentsReviewed: boolean;
  dismissed: boolean;
  collected: { ideaId: number; title: string; relation: "origin" | "source" } | null;
  related: Array<{ ideaId: number; title: string; status: Status; score: number; collaborators: Array<{ id: number; name: string }> }>;
  postText: string | null;
  votes: number;
  voted: boolean;
  claims: Claim[];
  reached: boolean;
  digest: { gist: string | null; facts: string[]; before: string | null; after: string | null; steps: string[]; caution: string | null } | null;
  likes: number | null;
  views: number | null;
  also: Array<{ url: string; author: string | null; postText: string | null }>;
  pick: "pin" | "drop" | null;
}

export interface TopicView {
  key: string;
  slot: Slot;
  lead: CardView;
  posts: CardView[];
  today: number;
  voices: number;
  departments: CardView["departments"];
  votes: number;
  voted: boolean;
  claims: Claim[];
  reached: boolean;
  collected: CardView["collected"];
  pick: "pin" | "drop" | null;
  must: { rank: number; reason: string } | null;
}

export interface Claim { id: number; personId: number | null; name: string; departmentId: string; step: string; line: string; at: string }

export interface IdeaSummary {
  id: number;
  title: string;
  summary: string;
  status: Status;
  proposer: { id: number; name: string } | null;
  collaborators: Array<{ id: number; name: string }>;
  departments: Array<{ id: string; name: string }>;
  nextStep: string | null;
  nextOwner: { id: number; name: string } | null;
  nextDue: string | null;
  version: number;
  cardCount: number;
  sources: string[];
  shelvedFrom: Status | null;
  createdAt: string;
  updatedAt: string;
}

export interface TodayView {
  date: string;
  slots: Array<{
    slot: Slot;
    run: { runId: string; firstAt: string; lastAt: string; received: number; created: number; duplicates: number; rejected: number } | null;
    cards: CardView[];
    topics: TopicView[];
    counts: Record<CardState, number>;
  }>;
}

export const STATUS_LABEL: Record<Status, Phrase> = {
  idea: L("想法", "Idea"), evaluating: L("评估中", "Evaluating"), doing: L("进行中", "In progress"), done: L("已落地", "Done"), shelved: L("搁置", "Shelved"),
};
