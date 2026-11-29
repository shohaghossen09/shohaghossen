/**
 * Everything SHOBOT says. Lines are written from the facts already on the site
 * (services, process, ratings, location) so the host never contradicts the content.
 */

export const INTRO_LINES = [
  "Hi! I'm SHOBOT, Shohag's robot host. Scroll down and I'll show you around!",
];

export const INTRO_FOLLOWUP = "Psst… I'll tag along while you scroll!";

export const CHAPTER_LINES: Record<string, string[]> = {
  hero: ["Welcome back to the top! Full-stack builds with a bit of magic."],
  about: [
    "Meet Shohag: a CSE grad turned Technical Team Lead who sweats the details.",
  ],
  services: [
    "Web design, creative dev, landing pages, UI/UX systems... he does it all!",
  ],
  work: [
    "35+ projects shipped! Tap a card to peek inside.",
  ],
  process: [
    "Discover, plan, design, build, refine, launch. No surprises, just progress.",
  ],
  value: [
    "Clean code, pixel-perfect UI and a 5.0 rating. Beep boop, that's quality!",
  ],
  contact: [
    "Like what you see? Let's build something together. Say hi to Shohag!",
  ],
};

export const ROUTE_LINES: Record<string, string> = {
  "/about": "This is Shohag's story. Take your time, I'll just hang out here!",
  "/work": "Welcome to the full work gallery. Pick a project and dive in!",
  "/cv": "Shohag's CV, all in one tidy place. Neat, right?",
};

export const CLICK_LINES = [
  "Beep boop! Need a hand?",
  "Hehe, hi again!",
  "Ooh, a visitor! Welcome!",
  "Systems happy. How can I help?",
];

export const TICKLE_LINES = ["Hehe, that tickles!", "Whee! Stop, my circuits giggle!"];

export const WAKE_LINES = ["Huh? I'm awake! I'm awake!", "Oh! Hi! I was just resting my eyes.", "Beep! Back online!"];

export const FAST_SCROLL_LINES = ["Whoa, slow down! I'm chasing you!", "Zoom zoom!"];

export const TIPS = [
  "Tip: the pill at the bottom takes you to About, Work and CV.",
  "I get sleepy if you leave me alone for too long... zzz.",
  "Try tickling me. Click a few times, fast!",
];

export const HELLO_LINES = ["Hello, friend!", "Hi there! Welcome!"];

export const EXPLORE_LINES = [
  "Great view from up here!",
  "I like exploring your page. So many spots to sit!",
  "Parkour! This site is my playground.",
  "Found a comfy ledge. Don't mind me!",
  "Up here I can see everything.",
  "Whoa, nice design. I'm just hanging out on it.",
];

export const FOOTER_LINES = [
  "Made it to the end! I'll sit right here.",
  "Nice view from the footer. Thanks for scrolling all the way!",
  "Pause for a sec. Let's talk if you like what you saw!",
];

export const NAP_LINE = "Okay, nap time. Wake me with a click!";

export const BYE_LINE = "Bye for now! Call me back anytime.";

export const BACK_LINE = "I'm back! Miss me?";

export const DIZZY_LINES = ["Whoa... the room is spinning!", "Note to self: spinning has side effects.", "Everything is wobbly... beep?"];
export const FLEX_LINES = ["Look at these circuits! Pure power.", "Gym day, every day. Beep!", "Strongest robot in the whole browser."];
export const ROBOT_LINES = ["Initiating robot dance!", "Beep boop, activating groove module.", "Doing the robot. On brand!"];
export const FLIP_LINES = ["Ta-da! Ten out of ten!", "Backflip: unlocked!", "Did you see that?! Nailed it."];
export const SNEEZE_LINES = ["Ah-choo! Excuse me, dusty pixels.", "Sorry! A rogue bug tickled my sensor.", "Bless me! Oops, I mean... bless you."];
export const SALUTE_LINES = ["Reporting for duty, captain!", "SHOBOT, ready for orders!", "Yes sir! Scrolling standby."];
export const KICK_LINES = ["Goal time!", "Watch this shot!", "Penalty kick! He shoots..."];
export const SHIMMY_LINES = ["Shake shake shake!", "My hips don't lie. They're servos.", "Dance break! Join me."];
export const TAP_LINES = ["Boop! You found my nose.", "Hey, personal space! ...kidding, hi!", "Tap tap! Is this a knock-knock joke?", "Careful, I'm ticklish in the antennas!", "Psst... you can scroll, I'll follow!"];

export const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
