import { createBrowserClient } from "@supabase/ssr";
import type { PerfilUsuario } from "@/lib/pje-importador/tipos-e-validadores";

export interface PerfilOperador {
  id: string;
  nome: string | null;
  email: string | null;
  perfil: PerfilUsuario;
  ativo: boolean;
}

const PERFIS_VALIDOS: readonly PerfilUsuario[] = ["gestao", "consultor", "dpo"];

export function isPerfilUsuario(valor: unknown): valor is PerfilUsuario {
  return (
    typeof valor === "string" &&
    (PERFIS_VALIDOS as readonly string[]).includes(valor)
  );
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

  const { data: perfil, error: erroPerfil } = await supabase
    .from("usuarios")
    .select("id, nome, email, perfil, ativo")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (erroPerfil) {
    throw new Error(
      `Falha ao consultar perfil do operador: ${erroPerfil.message}`
    );
  }

  if (!perfil || perfil.ativo !== true || !isPerfilUsuario(perfil.perfil)) {
    await supabase.auth.signOut();
    return null;
  }

  return {
    id: String(perfil.id),
    nome: perfil.nome ?? null,
    email: perfil.email ?? null,
    perfil: perfil.perfil,
    ativo: true,
  };
}