import { useState } from "react";
import { commerceApi } from "@/lib/commerce-api";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { toast } from "sonner";

export function CancelCustomerOrder({ id, number, onCancelled }: { id: string; number: string; onCancelled: () => void }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const cancel = async () => {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      await commerceApi(`/api/v1/account/orders/${encodeURIComponent(id)}/cancel`, { method: "POST" });
      setOpen(false);
      onCancelled();
      toast.success("Order cancelled");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The order could not be cancelled. Try again or contact support.");
    } finally {
      setPending(false);
    }
  };

  return <Dialog open={open} onOpenChange={value => { if (!pending) { setOpen(value); setError(""); } }}>
    <DialogTrigger asChild><button className="secondary danger" type="button">Cancel order</button></DialogTrigger>
    <DialogContent className="max-w-[calc(100vw-32px)] sm:max-w-lg" aria-busy={pending}>
      <DialogHeader><DialogTitle>Cancel order {number}?</DialogTitle><DialogDescription>The store will stop preparing this cash-on-delivery order.</DialogDescription></DialogHeader>
      {error && <p role="alert">{error}</p>}
      <DialogFooter>
        <button className="secondary" type="button" disabled={pending} onClick={() => setOpen(false)}>Keep order</button>
        <button className="primary danger" type="button" disabled={pending} onClick={() => void cancel()}>{pending ? "Cancelling…" : "Confirm cancellation"}</button>
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
