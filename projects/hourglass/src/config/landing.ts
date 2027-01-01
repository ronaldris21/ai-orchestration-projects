import type { Detail, Feature, Plan, Shot, SiteLink } from "@/components/marketing/types";
import reportsDark from "@/app/(marketing)/shots/reports-dark.webp";
import reportsLight from "@/app/(marketing)/shots/reports-light.webp";
import reportsPhoneDark from "@/app/(marketing)/shots/reports-phone-dark.webp";
import reportsPhoneLight from "@/app/(marketing)/shots/reports-phone-light.webp";
import reportsTabletDark from "@/app/(marketing)/shots/reports-tablet-dark.webp";
import reportsTabletLight from "@/app/(marketing)/shots/reports-tablet-light.webp";
import timesheetDark from "@/app/(marketing)/shots/timesheet-dark.webp";
import timesheetLight from "@/app/(marketing)/shots/timesheet-light.webp";
import timesheetPhoneDark from "@/app/(marketing)/shots/timesheet-phone-dark.webp";
import timesheetPhoneLight from "@/app/(marketing)/shots/timesheet-phone-light.webp";
import timesheetTabletDark from "@/app/(marketing)/shots/timesheet-tablet-dark.webp";
import timesheetTabletLight from "@/app/(marketing)/shots/timesheet-tablet-light.webp";
import trackerDark from "@/app/(marketing)/shots/tracker-dark.webp";
import trackerLight from "@/app/(marketing)/shots/tracker-light.webp";
import trackerPhoneDark from "@/app/(marketing)/shots/tracker-phone-dark.webp";
import trackerPhoneLight from "@/app/(marketing)/shots/tracker-phone-light.webp";
import trackerTabletDark from "@/app/(marketing)/shots/tracker-tablet-dark.webp";
import trackerTabletLight from "@/app/(marketing)/shots/tracker-tablet-light.webp";

// Every word and picture of the public page. Say only what the app does today; how to take the pictures again is in docs/design/landing.md.

const TRACKER: Shot = {
  alt: "The time tracker: a running timer with its project, above today's entries with their projects, tags and durations.",
  light: { wide: trackerLight, tablet: trackerTabletLight, phone: trackerPhoneLight },
  dark: { wide: trackerDark, tablet: trackerTabletDark, phone: trackerPhoneDark },
};
const TIMESHEET: Shot = {
  alt: "The timesheet for one week: a row per project, a column per day, and a total under each day.",
  light: { wide: timesheetLight, tablet: timesheetTabletLight, phone: timesheetPhoneLight },
  dark: { wide: timesheetDark, tablet: timesheetTabletDark, phone: timesheetPhoneDark },
};
const REPORTS: Shot = {
  alt: "The summary report for one week: total and billable hours, a chart of the time per day, and the hours and share of each project, two of them opened to show the people who worked on them.",
  light: { wide: reportsLight, tablet: reportsTabletLight, phone: reportsPhoneLight },
  dark: { wide: reportsDark, tablet: reportsTabletDark, phone: reportsPhoneDark },
};

export const LOG_IN: SiteLink = { label: "Log in", href: "/login" };
export const SIGN_UP: SiteLink = { label: "Sign up", href: "/signup" };
export const CREATE_ACCOUNT: SiteLink = { label: "Create your account", href: "/signup" };
export const SECTIONS: SiteLink[] = [
  { label: "Features", href: "/#features" },
  { label: "Pricing", href: "/#pricing" },
];
export const TAGLINE = "Time tracking for freelancers and small teams.";

export const META = {
  title: "Hourglass: time tracking for freelancers and small teams",
  description: "Start a timer in one click, sort your hours by client and project, and see where the week went. Hourglass is free to use.",
};

export const HERO = {
  title: "Know where your time went",
  text: "Hourglass tracks time for freelancers and small teams. Start a timer in one click, sort the hours by client and project, and see the week add up.",
  note: "Free to use, no card needed.",
  shot: TRACKER,
};

export const FEATURES: { title: string; features: Feature[]; details: Detail[] } = {
  title: "What you get",
  features: [
    {
      title: "Fill in the week you forgot to time",
      text: "The timesheet has a row for each project and a column for each day. Type the hours into a cell and the totals follow.",
      shot: TIMESHEET,
    },
    {
      title: "See what the week added up to",
      text: "Reports split your hours by project, client, person or tag, and keep billable time apart from the rest. Export any report as a CSV file.",
      shot: REPORTS,
    },
  ],
  details: [
    { title: "A timer that keeps going", text: "Reload the page or close the tab. The timer is still running when you come back." },
    { title: "Room for mistakes", text: "Change the times, project or description of any entry later. If you delete one by accident, undo it." },
    { title: "A calendar of your entries", text: "Look at a day or a week as blocks of time, and spot the gaps between them." },
    { title: "Clients, projects and tags", text: "Give each project a client and a color, and archive it when the work is done." },
    { title: "Your team, with roles", text: "Invite people with a link. Owners and admins see everyone's hours, and members see their own." },
    { title: "Your own time zone", text: "Each person sees times and dates in the zone and format they choose." },
  ],
};

export const PRICING: { title: string; plans: Plan[] } = {
  title: "Pricing",
  plans: [
    {
      name: "Free",
      text: "Everything on this page, for you and your team.",
      includes: [
        "Timer and manual entries",
        "Weekly timesheet",
        "Day and week calendar",
        "Clients, projects and tags",
        "Summary, detailed and weekly reports",
        "CSV export",
        "Team invites and roles",
        "Light and dark themes",
      ],
    },
  ],
};
