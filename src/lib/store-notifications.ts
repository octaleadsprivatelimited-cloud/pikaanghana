import { toast } from "sonner";

export function notifyBagAdded(productName: string) {
  toast.success(`${productName} added to your bag`, {
    action: { label: "View bag", onClick: () => window.location.assign("/cart") },
  });
}
