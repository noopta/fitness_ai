// Landing social proof (SOCIAL_PROOF_SPEC.md, design "Landing App Only v3").
//
// Content rules: every quote is verbatim from its source (the screenshots in
// the design handoff's resources/proof/, and Saeed's partner-video
// transcript). Separate messages and line breaks stay separate ("\n"): they
// are not joined into one sentence. Members appear by first name only.
import { ATHLETE_IG } from "@/lib/appLinks";

export type Proof = {
  src: "appstore" | "dm";
  platform: string;
  who: string;
  role?: string;
  title?: string;
  date: string;
  text: string;
};

export type AthletePhoto = { src: string; alt: string; pos: string; width: number; height: number };

export type Athlete = {
  key: "saeed" | "youssef" | "kavi";
  name: string;
  eyebrow: string;
  status?: string;
  chips?: string[];
  quote?: string;
  footnote?: string;
  ig: string;
  handle: string;
  photos: AthletePhoto[];
};

/** Live App Store average (5.0 at 30 Nov 2026). Keep current; no rating count for now. */
export const APP_STORE_AVERAGE = "5.0";

export const MEMBER_PROOF: Proof[] = [
  { src: "appstore", platform: "App Store review", title: "All in one app for my fitness goals!", who: "Burhan", date: "Jun 16",
    text: "This app literally does it all for you to reach your goals from the moment you wake up to when you sleep! As soon as you wake up, you can check in with how you’re feeling that day as a mental health check and log your breakfast lunch and dinner using useful AI features…" },
  { src: "dm", platform: "Instagram DM", who: "Tarik", role: "Lost 3 lbs in 2 weeks after a 10-month plateau", date: "Oct 10",
    text: "What I’ve been doing is comparing it to the old app I used to log on, chat gpt and google AI overview and so far the accuracy across them all has been great. What I love about this app rn is that when I take a snap, it breaks down the ingredients kinda and tracks that way\nAnd let me tell you the accuracy of this app so far is far better than what I was using to log" },
  { src: "appstore", platform: "App Store review", title: "Best App Ever!", who: "Adi", date: "May 21",
    text: "This app has helped me lose weight and hit my goals. The AI coach has built the best program for me for getting jacked and getting fit for soccer. Also, I’m on a cut and the calorie calculator has made my life so easy, just snap a pic or I type my food in and it gets it so accurat…" },
  { src: "dm", platform: "Instagram DM", who: "Member", date: "Apr 1",
    text: "I’m logging my workouts in your training platform rn, first of all congrats bc I can tell how much effort you’ve put into it\nIt’s incredibly well done, the interface is very clean and everything feels well thought out\n…\nNow that I’ve tried it I can confirm that, I’ll promote it to my gym rat friends" },
  { src: "dm", platform: "Text message", who: "Shuvanan", role: "CEO of Balto Bites, training back from shoulder surgery", date: "Sep 7",
    text: "So easy to log. And it does the thinking for u. I like putting in the description and the estimate it makes\nRather than trying to find the exact things in the meal like with other apps" },
  { src: "appstore", platform: "App Store review", title: "Amazing Meal Logger", who: "Wavvvvvvyyy", date: "May 12",
    text: "I’ve been using the meal logger feature and it works well! I can just snap a pic of my food and logs it!" },
  { src: "dm", platform: "Instagram DM", who: "Ambre", role: "Lawyer, fitting the gym around a heavy workload", date: "Apr 29",
    text: "Hey just wanted to let you know that the latest update with infinite research articles is great, I tend to spend a lot of time researching proper studies and get lost on way too many websites at once, so having all of the important (and accurate) informations on one platform is pretty great, thanks !!" },
  { src: "dm", platform: "Instagram DM", who: "Alex", role: "Member for months", date: "Oct 19",
    text: "Believe it or not I’ve done multiple assignments in my consumer behavior class and brought up Axiom multiple times\nAnalyzing the ads, and also talked abt an opinion leader (u) who helped me find the perfect app for everything" },
];

export const FEATURED_ATHLETE: Athlete = {
  key: "saeed",
  name: "Saeed Abi-Issa",
  eyebrow: "Axiom partner athlete",
  chips: ["Pro MMA · 2–0", "Canada's top prospect at 145 lb", "Featherweight"],
  // From his partner video (resources/saeed-video.srt, 00:12–00:43).
  quote: "I don't lift like bodybuilders. I lift for my sport. Not only has it got me more explosive, but it's able to help me understand my body.",
  footnote: "On his way to the UFC",
  ig: ATHLETE_IG.saeed,
  handle: "@saeed_abiissa",
  photos: [
    { src: "/athletes/saeed-belts.webp", alt: "Saeed Abi-Issa with his championship belts", pos: "center 20%", width: 808, height: 1200 },
    { src: "/athletes/saeed-founder.webp", alt: "Saeed Abi-Issa with the Axiom founder, holding an Axiom shirt", pos: "center 40%", width: 900, height: 1200 },
  ],
};

export const ALSO_TRAINING: Athlete[] = [
  {
    key: "youssef",
    name: "Youssef Zalal",
    eyebrow: "UFC featherweight · #9 ranked",
    status: "Supporting Axiom.",
    ig: ATHLETE_IG.youssef,
    handle: "@themorocandevil",
    photos: [
      { src: "/athletes/youssef-merch.webp", alt: "Youssef Zalal with the Axiom founder, holding Axiom merch", pos: "center 35%", width: 900, height: 1200 },
      { src: "/athletes/youssef-fight.webp", alt: "Youssef Zalal landing a knee in the UFC octagon", pos: "70% center", width: 804, height: 536 },
    ],
  },
  {
    key: "kavi",
    name: "Kavi",
    eyebrow: "Physique athlete",
    status: "Trains with Axiom.",
    ig: ATHLETE_IG.kavi,
    handle: "@kavi_l1fts",
    photos: [{ src: "/athletes/kavi.webp", alt: "Kavi at the gym, crediting @axiomtrainingapp", pos: "center 30%", width: 654, height: 1026 }],
  },
];
