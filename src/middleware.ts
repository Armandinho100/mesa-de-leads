import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

function redirecionarComCookies(
  request: NextRequest,
  supabaseResponse: NextResponse,
  pathname: string,
  erroQuery?: string
) {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  url.search = "";
  if (erroQuery) {
    url.searchParams.set("erro", erroQuery);
  }

  const redirectResponse = NextResponse.redirect(url);
  supabaseResponse.cookies.getAll().forEach((cookie) => {
    redirectResponse.cookies.set(cookie.name, cookie.value, cookie);
  });
  return redirectResponse;
}

export async function middleware(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({
            request,
          });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const rotaAtual = request.nextUrl.pathname;
  const ehRotaLogin = rotaAtual.startsWith("/login");

  if (!user) {
    if (ehRotaLogin) {
      return supabaseResponse;
    }
    return redirecionarComCookies(request, supabaseResponse, "/login");
  }

  const { data: perfil, error: erroConsulta } = await supabase
    .from("usuarios")
    .select("id, perfil, ativo")
    .eq("auth_user_id", user.id)
    .maybeSingle();

  if (erroConsulta) {
    return supabaseResponse;
  }

  if (!perfil || perfil.ativo !== true) {
    await supabase.auth.signOut();
    if (ehRotaLogin) {
      return supabaseResponse;
    }
    return redirecionarComCookies(
      request,
      supabaseResponse,
      "/login",
      "perfil_inativo"
    );
  }

  if (ehRotaLogin || rotaAtual === "/") {
    const destino =
      perfil.perfil === "gestao" ? "/importacoes-pje" : "/carteira-leads";
    return redirecionarComCookies(request, supabaseResponse, destino);
  }

  return supabaseResponse;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};