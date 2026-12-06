import type { MailMessage } from "./mail.service";

export type MailLocale = "bn" | "en";

export function resolveMailLocale(acceptLanguage: string | undefined): MailLocale {
  return acceptLanguage?.trim().toLowerCase().startsWith("en") ? "en" : "bn";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function emailHtml(params: {
  locale: MailLocale;
  heading: string;
  greeting: string;
  intro: string;
  url: string;
  button: string;
  expiry: string;
  ignore: string;
}): string {
  const { locale, heading, greeting, intro, url, button, expiry, ignore } = params;
  return [
    '<!doctype html><html><body style="margin:0;background:#f6f7f4;padding:24px;font-family:Arial,Helvetica,sans-serif;color:#1f2a1f">',
    '<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e3e7df;border-radius:16px;padding:28px">',
    `<h1 style="font-size:20px;line-height:1.4;margin:0 0 16px">${escapeHtml(heading)}</h1>`,
    `<p style="margin:0 0 12px">${escapeHtml(greeting)}</p>`,
    `<p style="margin:0 0 18px">${escapeHtml(intro)}</p>`,
    `<p style="margin:0 0 18px"><a href="${escapeHtml(url)}" style="display:inline-block;background:#2f6f3f;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:600">${escapeHtml(button)}</a></p>`,
    `<p style="margin:0 0 12px;color:#556255;font-size:13px">${escapeHtml(expiry)}</p>`,
    `<p style="margin:0;color:#556255;font-size:13px">${escapeHtml(ignore)}</p>`,
    `<p style="margin:22px 0 0;color:#556255;font-size:13px">PlantHaat${locale === "bn" ? " টিম" : " Team"}</p>`,
    "</div></body></html>",
  ].join("");
}

export function buildVerificationEmail(params: {
  name: string;
  url: string;
  locale?: MailLocale;
}): MailMessage {
  const { name, url, locale = "bn" } = params;
  const copy =
    locale === "bn"
      ? {
          subject: "PlantHaat অ্যাকাউন্ট যাচাই করুন",
          heading: "আপনার ইমেইল যাচাই করুন",
          greeting: `প্রিয় ${name},`,
          intro:
            "PlantHaat-এ স্বাগতম! আপনার অ্যাকাউন্ট সক্রিয় করতে ইমেইল ঠিকানাটি যাচাই করুন:",
          button: "ইমেইল যাচাই করুন",
          expiry: "এই লিঙ্কটি ২৪ ঘণ্টা পর্যন্ত কার্যকর থাকবে।",
          ignore: "আপনি যদি অ্যাকাউন্ট না তৈরি করেন, এই ইমেইলটি উপেক্ষা করতে পারেন।",
          team: "PlantHaat টিম",
        }
      : {
          subject: "Verify your PlantHaat account",
          heading: "Verify your email",
          greeting: `Hi ${name},`,
          intro: "Welcome to PlantHaat! Verify your email address to activate your account:",
          button: "Verify email",
          expiry: "This link expires in 24 hours.",
          ignore: "If you did not create an account, you can ignore this email.",
          team: "The PlantHaat Team",
        };
  return {
    to: "",
    subject: copy.subject,
    text: [
      copy.greeting,
      "",
      copy.intro,
      url,
      "",
      copy.expiry,
      copy.ignore,
      "",
      copy.team,
    ].join("\n"),
    html: emailHtml({
      locale,
      heading: copy.heading,
      greeting: copy.greeting,
      intro: copy.intro,
      url,
      button: copy.button,
      expiry: copy.expiry,
      ignore: copy.ignore,
    }),
  };
}

export function buildSellerApprovedEmail(params: { name: string; shopName?: string }): MailMessage {
  const { name, shopName } = params;
  return {
    to: "",
    subject: "Your PlantHaat seller account is approved",
    text: [
      `Hi ${name},`,
      "",
      `Great news - your seller application${shopName ? ` for "${shopName}"` : ""} has been approved.`,
      "You can now list products and start receiving orders.",
      "",
      "The PlantHaat Team",
    ].join("\n"),
  };
}

export function buildSellerRejectedEmail(params: { name: string; reason: string }): MailMessage {
  const { name, reason } = params;
  return {
    to: "",
    subject: "Your PlantHaat seller application needs attention",
    text: [
      `Hi ${name},`,
      "",
      "Unfortunately your seller application was not approved this time.",
      "",
      `Reason: ${reason}`,
      "",
      "You can update your application and submit it again.",
      "",
      "The PlantHaat Team",
    ].join("\n"),
  };
}

export function buildPasswordResetEmail(params: {
  name: string;
  url: string;
  locale?: MailLocale;
}): MailMessage {
  const { name, url, locale = "bn" } = params;
  const copy =
    locale === "bn"
      ? {
          subject: "PlantHaat পাসওয়ার্ড রিসেট করুন",
          heading: "পাসওয়ার্ড রিসেট করুন",
          greeting: `প্রিয় ${name},`,
          intro:
            "আপনার PlantHaat পাসওয়ার্ড রিসেট করার একটি অনুরোধ পাওয়া গেছে। নতুন পাসওয়ার্ড বেছে নিতে নিচের লিঙ্কটি ব্যবহার করুন:",
          button: "নতুন পাসওয়ার্ড দিন",
          expiry: "এই লিঙ্কটি ১ ঘণ্টা পর্যন্ত কার্যকর থাকবে।",
          ignore: "আপনি যদি অনুরোধ না করেন, এই ইমেইলটি নিরাপদে উপেক্ষা করতে পারেন।",
          team: "PlantHaat টিম",
        }
      : {
          subject: "Reset your PlantHaat password",
          heading: "Reset your password",
          greeting: `Hi ${name},`,
          intro:
            "We received a request to reset your PlantHaat password. Use the link below to choose a new one:",
          button: "Choose a new password",
          expiry: "This link expires in 1 hour.",
          ignore: "If you did not request this, you can safely ignore this email.",
          team: "The PlantHaat Team",
        };
  return {
    to: "",
    subject: copy.subject,
    text: [
      copy.greeting,
      "",
      copy.intro,
      url,
      "",
      copy.expiry,
      copy.ignore,
      "",
      copy.team,
    ].join("\n"),
    html: emailHtml({
      locale,
      heading: copy.heading,
      greeting: copy.greeting,
      intro: copy.intro,
      url,
      button: copy.button,
      expiry: copy.expiry,
      ignore: copy.ignore,
    }),
  };
}
