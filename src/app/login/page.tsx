'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { criarClienteNavegador } from '@/lib/supabase/navegador';
import type { PerfilUsuario } from '@/lib/pje-importador/tipos-e-validadores';

interface RegistroUsuario {
  id: string;
  nome: string | null;
  perfil: PerfilUsuario;
  ativo: boolean;
}

export default function PaginaLogin() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [mensagemErro, setMensagemErro] = useState<string | null>(null);

  async function aoEnviarFormulario(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setMensagemErro(null);
    setCarregando(true);

    try {
      const supabase = criarClienteNavegador();

      const { data: authData, error: erroAuth } = await supabase.auth.signInWithPassword({
        email: email.trim(),
        password: senha,
      });

      if (erroAuth || !authData.user) {
        setMensagemErro('E-mail ou senha inválidos.');
        return;
      }

      const userId = authData.user.id;
      const emailUsuario = authData.user.email;

      const { data: usuarioPorAuth } = await supabase
        .from('usuarios')
        .select('id, nome, perfil, ativo')
        .eq('auth_user_id', userId)
        .maybeSingle();

      let perfilUsuario: RegistroUsuario | null = usuarioPorAuth as RegistroUsuario | null;

      if (!perfilUsuario) {
        const { data: usuarioPorId } = await supabase
          .from('usuarios')
          .select('id, nome, perfil, ativo')
          .eq('id', userId)
          .maybeSingle();
        perfilUsuario = usuarioPorId as RegistroUsuario | null;
      }

      if (!perfilUsuario && emailUsuario) {
        const { data: usuarioPorEmail } = await supabase
          .from('usuarios')
          .select('id, nome, perfil, ativo')
          .eq('email', emailUsuario)
          .maybeSingle();
        perfilUsuario = usuarioPorEmail as RegistroUsuario | null;
      }

      if (!perfilUsuario) {
        await supabase.auth.signOut();
        setMensagemErro('Usuário autenticado, mas sem cadastro na tabela de usuários.');
        return;
      }

      if (!perfilUsuario.ativo) {
        await supabase.auth.signOut();
        setMensagemErro('Seu acesso está inativo. Fale com a gestão.');
        return;
      }

      if (perfilUsuario.perfil === 'gestao') {
        router.push('/importacoes-pje');
      } else {
        router.push('/carteira-leads');
      }
      router.refresh();
    } catch {
      setMensagemErro('Não foi possível concluir o login agora. Tente novamente.');
    } finally {
      setCarregando(false);
    }
  }

  return (
    <main className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center px-4">
      <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900 p-8 shadow-xl">
        <div className="mb-6">
          <span className="inline-block rounded bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-400 border border-amber-500/20">
            CRM Jurídico • PJe
          </span>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white">
            Acessar o sistema
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Entre com suas credenciais para gerenciar leads e importações.
          </p>
        </div>

        <form onSubmit={aoEnviarFormulario} className="space-y-4">
          <div>
            <label htmlFor="email" className="block text-sm font-medium text-slate-300 mb-1">
              E-mail
            </label>
            <input
              id="email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="seu.email@escritorio.com.br"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="senha" className="block text-sm font-medium text-slate-300 mb-1">
              Senha
            </label>
            <input
              id="senha"
              type="password"
              required
              autoComplete="current-password"
              value={senha}
              onChange={(e) => setSenha(e.target.value)}
              placeholder="••••••••"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>

          {mensagemErro && (
            <div className="rounded-lg border border-red-500/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-300">
              {mensagemErro}
            </div>
          )}

          <button
            type="submit"
            disabled={carregando}
            className="w-full rounded-lg bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-amber-400 disabled:opacity-50"
          >
            {carregando ? 'Entrando...' : 'Entrar'}
          </button>
        </form>
      </div>
    </main>
  );
}