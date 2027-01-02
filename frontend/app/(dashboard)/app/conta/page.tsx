import { redirect } from "next/navigation";

export default function ContaPage() {
  redirect("/app/carteira?biometria=1");
}
