import { createBrowserClient } from "@supabase/ssr";

export interface PerfilOperador {
  id: string;
  nome: string | null;
  email: string | null;
  perfil: "gestao" | "consultor" | "dpo" | string;
  ativo: boolean;
}

export async function obterOperadorAtivo(): Promise<PerfilOperador | null> {
  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  const {
    data: { user },
    error: erroAuth,
  } = await supabase.auth.getUser();

  if (erroAuth || !user) {
    return null;
  }

  let { data: perfil, error: erroPerfil } = await supabase
    .from("usuarios")
    .select("id, nome, email, perfil, ativo")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (!perfil && !erroPerfil) {
    const porId = await supabase
      .from("usuarios")
      .select("id, nome, email, perfil, ativo")
      .eq("id", user.id)
      .maybeSingle();
    perfil = porId.data;
    erroPerfil = porId.error;
  }

  if (!perfil && !erroPerfil && user.email) {
    const porEmail = await supabase
      .from("usuarios")
      .select("id, nome, email, perfil, ativo")
      .eq("email", user.email)
      .maybeSingle();
    perfil = porEmail.data;
    erroPerfil = porEmail.error;
  }

  if (erroPerfil || !perfil || perfil.ativo === false) {
    await supabase.auth.signOut();
    return null;
  }

  return perfil as PerfilOperador;
}