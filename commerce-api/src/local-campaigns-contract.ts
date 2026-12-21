export const campaignKinds = ["PROMOTION", "PRODUCT_LAUNCH", "REFERRAL", "AFFILIATE", "INFLUENCER", "WELCOME", "ORDER_FOLLOWUP", "REACTIVATION", "WIN_BACK", "BAG_RECOVERY", "CHECKOUT_RECOVERY"] as const;
export const campaignAudiences = ["ALL_OPTED_IN", "NEWSLETTER", "NEW", "REPEAT", "HIGH_VALUE", "INACTIVE"] as const;
export const fixtureCampaignChannels = ["EMAIL", "SMS", "WHATSAPP", "PUSH"] as const;
export type FixtureCampaignChannel = typeof fixtureCampaignChannels[number];
export type CampaignKind = typeof campaignKinds[number];
export type CampaignAudience = typeof campaignAudiences[number];
export type CampaignSpec = {
  name: string;
  kind: CampaignKind;
  audience: CampaignAudience;
  subject: string;
  body: string;
  callToAction: string;
  destination: string;
  source: string;
  medium: string;
  tag: string;
  partner: string;
  startsAt: string;
  endsAt: string;
  channels?: FixtureCampaignChannel[];
};
export type CampaignAttribution = { id: string; source: string; medium: string; tag: string; partner?: string };
export type SocialCampaignPreview = { destination: string; title: string; message: string; link: string; expiresAt: string };
export type CampaignPreviewDto = {
  id: string; subject: string; body: string; callToAction: string; href: string; date: string; viewed: boolean; channel: FixtureCampaignChannel;
};
export type CampaignRow = CampaignSpec & {
  id: string; state: string; revision: number; previews: number; viewed: number; visits: number; orders: number; sales: number;
  link: string;
};
