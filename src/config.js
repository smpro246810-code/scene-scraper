import "dotenv/config";

export const config = {
  performerUrl:
    process.env.DATA18_PERFORMER_URL ?? "https://www.data18.com/name/ellie-nova",
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseSecretKey:
    process.env.SUPABASE_SECRET_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY ??
    process.env.SUPABASE_KEY,
};
