import { createFileRoute } from "@tanstack/react-router";
import { SharedWishlist } from "@/components/store/SharedWishlist";

export const Route = createFileRoute("/shared-wishlist")({
  component: SharedWishlist,
  head: () => ({ meta: [{ title: "Shared wishlist | pikaanghana" }, { name: "robots", content: "noindex, nofollow" }] }),
});
