export const socialChannels = {
  whatsapp: "WhatsApp",
  facebook: "Facebook",
  pinterest: "Pinterest",
  email: "Email",
} as const;
export type SocialChannel = keyof typeof socialChannels;
export const socialCampaignChannels = ["whatsapp", "facebook", "pinterest", "instagram"] as const;
export type SocialCampaignChannel = typeof socialCampaignChannels[number];
export const campaignChannelLabels = { ...socialChannels, instagram: "Instagram" } as const;

export function socialShareUrl(channel: SocialChannel, url: string, title: string) {
  const target = new URL(url);
  if (target.protocol !== "http:" && target.protocol !== "https:") throw new Error("A storefront URL is required.");
  const link = target.href;
  if (channel === "email") return `mailto:?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(link)}`;
  if (channel === "whatsapp") return `https://api.whatsapp.com/send?${new URLSearchParams({ text: `${title}\n${link}` })}`;
  if (channel === "facebook") return `https://www.facebook.com/sharer/sharer.php?${new URLSearchParams({ u: link })}`;
  return `https://www.pinterest.com/pin/create/button/?${new URLSearchParams({ url: link, description: title })}`;
}
