# TrustGO Mobile (React Native + Expo)

Isolated mobile foundation reusing the same Supabase Auth and Next.js backend APIs (`Bearer <access_token>`).

## Environment variables (`mobile/.env`)

```env
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
EXPO_PUBLIC_API_URL=http://YOUR_LAN_IP:3000
```

## Run locally

```bash
cd mobile
npm install
npx expo start
```

No backend rules or SQL migrations are duplicated in this directory.
