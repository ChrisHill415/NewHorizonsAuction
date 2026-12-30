import { CARD_SAFETY_NOTE, PAYMENT_OPTIONS } from "@/lib/payment-info";

/** The card and check options. The wording lives in lib/payment-info.ts. */
export function HowToPay({ heading = "How to pay" }: { heading?: string }) {
  return (
    <section id="how-to-pay" className="scroll-mt-6 border border-slate-200 bg-white p-6 text-left shadow-sm sm:p-8">
      <h3 className="text-center text-sm font-semibold uppercase tracking-[0.15em] text-[#050505]">{heading}</h3>
      <div className="mt-5 grid gap-6 sm:grid-cols-2">
        {PAYMENT_OPTIONS.map((option) => (
          <div key={option.title}>
            <h4 className="font-semibold text-[#050505]">{option.title}</h4>
            <p className="mt-1 text-sm leading-relaxed text-slate-600">
              {option.text}
            </p>
          </div>
        ))}
      </div>
      <p className="mt-5 text-sm font-semibold leading-relaxed text-[#050505]">{CARD_SAFETY_NOTE}</p>
    </section>
  );
}
