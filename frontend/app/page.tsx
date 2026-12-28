import { cookies } from "next/headers";
import { redirect } from "next/navigation";

export default function HomePage() {
  // The dashboard checks the session with the server before displaying any data.
  const token = cookies().get(process.env.COOKIE_NAME || "credix_token");
  redirect(token?.value ? "/app/carteira" : "/login");
}
