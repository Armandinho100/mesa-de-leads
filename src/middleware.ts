import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          )
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          )
        },
      },
    }
  )

  // Valida o JWT diretamente no servidor do Supabase (mais seguro que getSession)
  const {
    data: { user },
  } = await supabase.auth.getUser()

  const rotaAtual = request.nextUrl.pathname
  const ehRotaLogin = rotaAtual.startsWith('/login')

  // 1. Se não estiver autenticado e tentar aceder a qualquer rota protegida -> vai para /login
  if (!user && !ehRotaLogin) {
    const url = request.nextUrl.clone()
    url.pathname = '/login'
    return NextResponse.redirect(url)
  }

  // 2. Se estiver autenticado, valida se o perfil está ativo em public.usuarios
  if (user && !ehRotaLogin) {
    const { data: perfil } = await supabase
      .from('usuarios')
      .select('id, ativo')
      .eq('auth_user_id', user.id)
      .maybeSingle()

    if (!perfil || perfil.ativo === false) {
      await supabase.auth.signOut()
      const url = request.nextUrl.clone()
      url.pathname = '/login'
      url.searchParams.set('erro', 'perfil_inativo')
      return NextResponse.redirect(url)
    }
  }

  // 3. Se já estiver logado e ativo e tentar abrir /login -> redireciona para /carteira-leads
  if (user && ehRotaLogin) {
    const url = request.nextUrl.clone()
    url.pathname = '/carteira-leads'
    return NextResponse.redirect(url)
  }

  return supabaseResponse
}

export const config = {
  matcher: [
    /*
     * Aplica o middleware a todas as rotas, exceto ficheiros estáticos e imagens
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
}