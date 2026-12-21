import { useState, type FormEvent } from "react";
import { CommerceApiError, commerceApi } from "@/lib/commerce-api";

type RatePreview = {
  status: "UNSERVICEABLE" | "RATE_UNAVAILABLE" | "ESTIMATED";
  prepaid: boolean;
  cod: boolean;
  estimatedAmountPaise: number | null;
};

const inr = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });

export function AdminDelhiveryPreview({ ready, pickupPin }: { ready: boolean; pickupPin: string }) {
  const [destinationPin, setDestinationPin] = useState("500081");
  const [weightGrams, setWeightGrams] = useState("500");
  const [paymentMethod, setPaymentMethod] = useState("PREPAID");
  const [result, setResult] = useState<RatePreview | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [loading, setLoading] = useState(false);

  const preview = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!ready || loading) return;
    setResult(null);
    setErrorMessage("");
    setLoading(true);
    try {
      const data = await commerceApi<RatePreview>("/api/v1/admin/integrations/delhivery/rate-preview", {
        method: "POST",
        body: JSON.stringify({ destinationPin: destinationPin.trim(), weightGrams: Number(weightGrams), paymentMethod }),
      });
      setResult(data);
    } catch (error) {
      setErrorMessage(error instanceof CommerceApiError ? error.message : "Could not preview this route.");
    } finally {
      setLoading(false);
    }
  };

  const clearResult = () => {
    setResult(null);
    setErrorMessage("");
  };

  return (
    <form className="integration-form-section delhivery-preview" onSubmit={preview}>
      <div>
        <h3>Local delivery estimate</h3>
        <p>Test PIN coverage and surface charges using synthetic rates. Try 500081, 400064, or 700001.</p>
        {ready
          ? <small>Pickup PIN {pickupPin}</small>
          : <small>Enable and save the fixture with a pickup PIN before previewing.</small>}
      </div>
      <div className="integration-form-grid">
        <label>
          Destination PIN
          <input inputMode="numeric" pattern="[1-9][0-9]{5}" maxLength={6} value={destinationPin}
            disabled={loading} required onChange={(event) => { setDestinationPin(event.target.value); clearResult(); }} />
        </label>
        <label>
          Parcel weight (g)
          <input type="number" min="1" max="30000" step="1" value={weightGrams} disabled={loading}
            required onChange={(event) => { setWeightGrams(event.target.value); clearResult(); }} />
        </label>
        <label>
          Payment method
          <select value={paymentMethod} disabled={loading}
            onChange={(event) => { setPaymentMethod(event.target.value); clearResult(); }}>
            <option value="PREPAID">Prepaid</option>
            <option value="COD">Cash on delivery</option>
          </select>
        </label>
      </div>
      <div>
        <button type="submit" className="secondary" disabled={!ready || loading}>
          {loading ? "Checking…" : "Preview estimated charge"}
        </button>
      </div>
      {ready && errorMessage && <p className="integration-alert error" role="alert">{errorMessage}</p>}
      {ready && result && (
        <div className="integration-alert" role="status">
          <span>
            {result.estimatedAmountPaise !== null
              ? `Fixture surface estimate ${inr.format(result.estimatedAmountPaise / 100)}.`
              : result.status === "RATE_UNAVAILABLE" ? "The fixture returned no rate for this route." : "The selected payment method is unavailable for this PIN."}
            {" "}Prepaid {result.prepaid ? "available" : "unavailable"}. Cash on delivery {result.cod ? "available" : "unavailable"}.
          </span>
        </div>
      )}
    </form>
  );
}
