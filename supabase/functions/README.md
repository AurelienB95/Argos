# Proxy SumUp — Supabase Edge Function (Argos / GitHub Pages)

Argos étant une PWA statique hébergée sur **GitHub Pages**, les appels directs du navigateur vers `api.sumup.com` sont bloqués par **CORS** et exposeraient votre clé SumUp dans le client.

Cette Edge Function Supabase sert de proxy serverless sécurisé (hébergement gratuit inclus dans Supabase) avec **pagination automatique** et **filtrage par dates**.

## 1. Déploiement via Supabase CLI

```bash
# 1. Connexion et lien avec votre projet Supabase
npx supabase login
npx supabase link --project-ref VOTRE_PROJECT_REF

# 2. Enregistrer vos secrets côté serveur (jamais dans GitHub Pages)
npx supabase secrets set SUMUP_API_KEY="sup_sk_VOTRE_CLE"
npx supabase secrets set SUMUP_MERCHANT_CODE="VOTRE_CODE_MARCHAND"   # optionnel mais recommandé (API v2.1)

# Optionnel : restreindre CORS à votre URL GitHub Pages
# npx supabase secrets set ALLOWED_ORIGIN="https://votre-pseudo.github.io"

# 3. Déployer la fonction
npx supabase functions deploy sumup-proxy
```

> **Note sur les clés `sb_publishable_...` :** si votre projet utilise les nouvelles clés publishable au lieu d’un JWT `anon`, déployez avec :
> ```bash
> npx supabase functions deploy sumup-proxy --no-verify-jwt
> ```

## 2. Configuration dans Argos

1. Ouvrez **Réglages → Terminal SumUp**.
2. Cliquez sur **« Utiliser l’Edge Function Supabase »** pour pré-remplir :
   ```
   https://VOTRE_PROJECT_REF.supabase.co/functions/v1/sumup-proxy
   ```
3. Laissez le champ **SumUp API Key** vide (la clé reste stockée uniquement dans les secrets Supabase).
4. Enregistrez les réglages, puis lancez **Synchroniser SumUp** depuis l’onglet **Contrôle**.
