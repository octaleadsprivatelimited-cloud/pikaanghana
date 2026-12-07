import { useEffect } from "react";
import { Toaster, toast } from "sonner";
import { cartNoticeEvent } from "@/lib/cart-state";

export function StoreNotifications() {
  useEffect(() => {
    const display = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string; kind?: string }>).detail;
      if (!detail?.message) return;
      if (detail.kind === "info") toast.info(detail.message, { id: "bag-storage-notice" });
      else toast.error(detail.message, { id: "bag-update-error" });
    };
    window.addEventListener(cartNoticeEvent, display);
    return () => window.removeEventListener(cartNoticeEvent, display);
  }, []);
  return <Toaster position="bottom-center" richColors closeButton visibleToasts={3} duration={4200} />;
}
