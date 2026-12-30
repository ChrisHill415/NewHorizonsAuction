// How winners pay. Every bidder page reads its payment wording from here, so
// changing the rules means editing only this file. The winner email should say
// the same thing.
//
// These pages are public. Keep the Valor Pay link and the mailing address OUT
// of this file: they go only in the winner email.

export const PAYMENT_OPTIONS = [
  {
    title: "Pay by card",
    text: "Pay online through a secure Valor Pay link. The link is in your winner email.",
  },
  {
    title: "Mail a check",
    text: "Mail your check within 14 days of the auction closing. The mailing address is in your winner email.",
  },
] as const;

export const CARD_SAFETY_NOTE =
  "Never send your card number by email. We will never ask you to.";
