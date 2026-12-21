import { refresh } from './handler.ts'

const config = {
  secret: Deno.env.get('FX_SIGNING_KEY') ?? '',
  environment: Deno.env.get('FX_ENVIRONMENT') ?? '',
  url: Deno.env.get('SUPABASE_URL') ?? '',
  key: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
}

Deno.serve(request => refresh(request,config))
