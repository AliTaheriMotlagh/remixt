// The settings' values and their defaults, and the part every browser gets.
// Split from registry.ts (the admin page's field list, with every label and
// help text in two languages) so pages don't download the admin's words just
// to read a setting. registry.ts re-exports all of this.

export type Split = { platform: number; artists: number; remixers: number };

export type AppSettings = {
  shares: {
    /** A remix's page, or a remix on the radio (basis points: 10,000 = 100%). */
    remix: Split;
    /** A library song played as it is (the radio): no remixer. */
    song: Split;
    /** Each song's uploader, of every ad using it, out of Remixt's part. */
    uploader: number;
    /** Each song's miner (whose computer split it), out of Remixt's part. */
    miner: number;
    /** A remix of a remix: this part of the remixers' share goes to the remix it came from. */
    parent: number;
    /** How much a used vocal counts against other parts in the artists' share. */
    vocalWeight: number;
    /** A remix's maker always keeps at least this part of the remixers' share when sharing it. */
    ownerKeeps: number;
  };
  payouts: {
    holdDays: number;
    /** The least paid out at once (micros: $1 = 1,000,000). */
    minMicros: number;
    unclaimedYears: number;
    /** Toman per US dollar; 0 = not set (Persian pages show dollars). */
    tomanRate: number;
  };
  ads: {
    /** A view counts when this much of the ad is on screen (basis points)… */
    viewShare: number;
    /** …for this long, in a visible tab. */
    viewMs: number;
    paidViewsPerAddress: number;
    /** Lowest price per 1,000 paid views (micros). */
    floors: { card: number; audio: number; promote: number };
  };
  audio: {
    maxSeconds: number;
    skipAfter: number;
    paidAfter: number;
    prerollEveryMinutes: number;
    prerollFreeFirst: boolean;
    visitGapMinutes: number;
    radioEveryMinutes: number;
    /** The first radio break comes after this much listening (then one per radioEveryMinutes). */
    radioFirstMinutes: number;
  };
  features: {
    ads: boolean;
    audioAds: boolean;
    selfServe: boolean;
    promotions: boolean;
    signups: boolean;
    wrongInfo: boolean;
    /** Remixt's own ads fill a picture spot no paying ad takes. */
    houseAds: boolean;
    /** Remixt's own audio (a station ID) in a radio break no paying ad takes. */
    houseRadio: boolean;
    /** Remixt's own audio before a remix when no paying ad takes the spot (pays nobody, so off unless chosen). */
    housePreroll: boolean;
    /** First-party analytics (Admin → Analytics): page views, sessions, sources. */
    analytics: boolean;
    /** Publishing, payouts and paying for Plus need a confirmed email (sign-up sends the link). */
    requireVerifiedEmail: boolean;
  };
  mining: {
    base: number;
    longSong: number;
    firstToday: number;
    rushMultiplier: number;
    longSongMinutes: number;
    rushAfterMinutes: number;
  };
  limits: {
    signupsPerHour: number;
    wrongPasswordsPerAccount: number;
    loginsPerAddress: number;
    takedownsPerHour: number;
    claimsPerDay: number;
    jamInvitesPerHour: number;
    adsPerDay: number;
    adPaymentsPerDay: number;
    wrongInfoPerHour: number;
  };
  security: {
    /** The captcha's work: the browser tries up to this many answers (≈1.5 s at 50,000 on a laptop). */
    captchaWork: number;
  };
  payTo: { en: string; fa: string };
  /** Free (ads, no server features) and Plus (everything, no ads) — see lib/plans.ts. */
  plans: {
    /** Off: there's one plan and everyone has everything (as before plans existed). */
    enabled: boolean;
    monthlyMicros: number;
    yearlyMicros: number;
    /** Toman a month when paying by hand (card to card); 0 = the dollar price at the Toman rate. */
    tomanMonthly: number;
    /** What only Plus can use (each of these runs on Remixt's servers or costs it money). */
    plusOnlyLinkImport: boolean;
    plusOnlyQueue: boolean;
    plusOnlyAi: boolean;
    plusOnlyLyricsWeb: boolean;
    /** Plus members see and hear no ads. */
    plusNoAds: boolean;
    /** Ways to pay offered on /plus (each also needs its keys; Admin → Plans says which are connected). */
    stripe: boolean;
    paypal: boolean;
    manual: boolean;
    /** How to pay by hand (card number, Sheba, USDT…) on the English and Persian pages. */
    manualHowEn: string;
    manualHowFa: string;
  };
  /**
   * Ad networks (Google AdSense, or another network such as Yektanet or
   * Mediaad) fill a picture spot no paying campaign takes. They pay Remixt
   * once a month; the owner enters what came in (Admin → Ads & earnings →
   * Ad networks) and it's shared by the same rules, by each page's views.
   */
  network: {
    adsense: boolean;
    /** "ca-pub-1234567890123456" (AdSense → Account → Account information). */
    adsenseClient: string;
    /** A display ad unit's id (AdSense → Ads → By ad unit), digits only. */
    adsenseSlot: string;
    other: boolean;
    /** What it's called in Admin. */
    otherName: string;
    /** The network's script (https), loaded once on pages with a spot. */
    otherScript: string;
    /** The id of the element the network fills (its panel gives one per position). */
    otherElementId: string;
    /** Which network a Persian page gets when both are on. */
    persianOther: boolean;
    /** Extra lines for /ads.txt (the networks' sellers lines; AdSense's own line is written for you). */
    adsTxt: string;
  };
  /** The site's own AI (the Studio's co-producer) on Remixt's OpenRouter key, metered in tokens. */
  ai: {
    /** The OpenRouter model id, e.g. "anthropic/claude-sonnet-5.5". */
    model: string;
    freeTokensPerDay: number;
    plusTokensPerDay: number;
  };
};

const M = 1_000_000;

/** What Remixt runs on before the owner changes anything (the values the site was built with). */
export const DEFAULTS: AppSettings = {
  shares: {
    remix: { platform: 3_000, artists: 4_000, remixers: 3_000 },
    song: { platform: 4_000, artists: 6_000, remixers: 0 },
    uploader: 500,
    miner: 300,
    parent: 2_500,
    vocalWeight: 2,
    ownerKeeps: 1_000,
  },
  payouts: { holdDays: 30, minMicros: 10 * M, unclaimedYears: 3, tomanRate: 0 },
  ads: { viewShare: 5_000, viewMs: 1_000, paidViewsPerAddress: 60, floors: { card: M / 2, audio: 2 * M, promote: M / 2 } },
  audio: { maxSeconds: 15, skipAfter: 5, paidAfter: 5, prerollEveryMinutes: 30, prerollFreeFirst: true, visitGapMinutes: 30, radioEveryMinutes: 20, radioFirstMinutes: 3 },
  features: {
    ads: true,
    audioAds: true,
    selfServe: true,
    promotions: true,
    signups: true,
    wrongInfo: true,
    houseAds: true,
    houseRadio: true,
    housePreroll: false,
    analytics: true,
    requireVerifiedEmail: true,
  },
  mining: { base: 10, longSong: 5, firstToday: 5, rushMultiplier: 2, longSongMinutes: 5, rushAfterMinutes: 15 },
  limits: {
    // Phone networks put many people behind one address (CGNAT, common in Iran): 5 an hour turned real people away.
    signupsPerHour: 20,
    wrongPasswordsPerAccount: 8,
    loginsPerAddress: 30,
    takedownsPerHour: 10,
    claimsPerDay: 20,
    jamInvitesPerHour: 30,
    adsPerDay: 20,
    adPaymentsPerDay: 10,
    wrongInfoPerHour: 10,
  },
  security: { captchaWork: 50_000 },
  payTo: { en: "", fa: "" },
  plans: {
    enabled: false,
    monthlyMicros: 4_990_000,
    yearlyMicros: 49_990_000,
    tomanMonthly: 0,
    plusOnlyLinkImport: true,
    plusOnlyQueue: true,
    plusOnlyAi: false,
    plusOnlyLyricsWeb: false,
    plusNoAds: true,
    stripe: true,
    paypal: true,
    manual: true,
    manualHowEn: "",
    manualHowFa: "",
  },
  network: {
    adsense: false,
    adsenseClient: "",
    adsenseSlot: "",
    other: false,
    otherName: "",
    otherScript: "",
    otherElementId: "",
    persianOther: true,
    adsTxt: "",
  },
  ai: { model: "anthropic/claude-sonnet-5.5", freeTokensPerDay: 20_000, plusTokensPerDay: 400_000 },
};

/** What every browser gets: all but the limits, security and the ads.txt lines. */
export type PublicSettings = Omit<AppSettings, "limits" | "security" | "network"> & { network: Omit<AppSettings["network"], "adsTxt"> };
export function publicSettings(s: AppSettings): PublicSettings {
  const { limits: _limits, security: _security, network, ...rest } = s;
  void _limits;
  void _security;
  const { adsTxt: _adsTxt, ...publicNetwork } = network;
  void _adsTxt;
  return { ...rest, network: publicNetwork };
}
