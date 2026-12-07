import { redirect } from "next/navigation";

// Compatibilidad con el enlace de la primera versión del borrador.
export default function LegacyBirthdayRoute() {
  redirect("/cumpleanos");
}
