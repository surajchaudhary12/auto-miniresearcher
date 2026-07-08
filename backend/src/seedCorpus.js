// Built-in corpus of mock e-commerce PRD / experiment-readout snippets.
// Used as grounding documents for the "growth-experiments" domain preset,
// and as the fallback corpus when Semantic Scholar is unreachable.
export const SEED_CORPUS = [
  {
    title: 'Experiment Readout: One-Tap Reorder on Order History',
    abstract:
      'A/B test on 2.1M returning buyers. Adding a one-tap "Reorder" button to past-order cards lifted repeat purchase conversion by 4.8% (p<0.01) and reduced time-to-checkout by 31s median. Effect concentrated in grocery and household categories; fashion showed no lift. Guardrails: no change in return rate. Recommendation: ship to 100%, explore category-aware placement.',
    year: 2025,
    url: 'internal://experiments/reorder-one-tap',
  },
  {
    title: 'PRD: Price-Drop Alerts on Wishlisted Items',
    abstract:
      'Proposal to notify users via push when a wishlisted item drops >10% in price. Hypothesis: wishlists capture high intent but only 6% of wishlisted items convert within 30 days. Prior art from competitor teardowns suggests 15-25% open rates on price-drop pushes. Risks: notification fatigue, margin erosion if sellers game the discount threshold. Success metric: wishlist-to-order conversion within 7 days of alert.',
    year: 2025,
    url: 'internal://prd/price-drop-alerts',
  },
  {
    title: 'Experiment Readout: Free-Shipping Progress Bar in Cart',
    abstract:
      'Cart-level progress bar ("Add ₹120 more for free delivery") tested on 900k sessions. Average order value rose 7.2%; cart abandonment fell 1.9pp. Negative: 3% of users added low-margin filler items then returned them, partially offsetting gains. Follow-up: recommend high-margin filler items in the progress-bar upsell carousel.',
    year: 2024,
    url: 'internal://experiments/free-shipping-bar',
  },
  {
    title: 'PRD: Social Proof Badges on Product Cards',
    abstract:
      'Add "1.2k bought this week" and "Trending in your city" badges to listing cards. Hypothesis: social proof reduces choice paralysis in long browse feeds. Offline analysis shows products with >500 weekly orders have 2.3x add-to-cart rate; badges may transfer some of that signal to mid-tail items. Risks: herding effects starving new sellers; badge blindness after 2-3 weeks. Requires holdout to measure novelty decay.',
    year: 2025,
    url: 'internal://prd/social-proof-badges',
  },
  {
    title: 'Experiment Readout: WhatsApp Cart-Abandonment Nudges',
    abstract:
      'Sent WhatsApp reminders 4h after cart abandonment to opted-in users (n=450k). Recovery rate 11.4% vs 8.1% for email control. However, unsubscribe rate doubled among users receiving >2 nudges/week. Winning variant included a product image and a single CTA; discount-led variants recovered more carts but cut contribution margin 5%. Recommendation: cap at 1 nudge per cart, no blanket discounts.',
    year: 2024,
    url: 'internal://experiments/whatsapp-cart-nudge',
  },
  {
    title: 'PRD: Vernacular Search Query Understanding',
    abstract:
      'Support Hinglish and 6 regional-language queries in product search. 28% of search sessions from tier-2/3 cities contain non-English tokens; these sessions have 40% higher null-result rates. Proposal: transliteration layer plus a fine-tuned query-rewrite model, fallback to category classifier. Success metric: null-result rate and search-to-ATC conversion for vernacular sessions.',
    year: 2025,
    url: 'internal://prd/vernacular-search',
  },
  {
    title: 'Experiment Readout: Size-Recommendation Widget in Fashion PDP',
    abstract:
      'ML size recommender ("87% of buyers your height chose M") on fashion product pages. Return rate for size-related reasons dropped 2.7pp on treated PDPs; conversion unchanged. Widget interaction rate 19%. Cold-start problem for new SKUs without purchase history; fallback to brand-level size curves performed within 0.4pp of full model. Ship decision: yes, with brand-curve fallback.',
    year: 2024,
    url: 'internal://experiments/size-recommender',
  },
  {
    title: 'PRD: Gamified Daily Check-In Rewards',
    abstract:
      'Daily-streak coin rewards redeemable as cart discounts. Hypothesis: habitual app opens lift mid-funnel browse and eventually orders. Benchmarks from regional competitors show DAU lifts of 8-15% but weak order attribution. Key risk: reward-farming segments with near-zero purchase intent inflating engagement metrics. Proposal includes an intent-weighted reward curve and a 90-day incrementality holdout.',
    year: 2025,
    url: 'internal://prd/daily-checkin-rewards',
  },
  {
    title: 'Experiment Readout: Delivery-Date Promise on Listing Page',
    abstract:
      'Showing "Get it by Thursday" on listing cards (not just PDP) tested across 1.4M sessions. Add-to-cart rate +3.1%, order conversion +1.8%. Promise accuracy matters: cohorts that experienced a missed promise showed 9% lower 30-day repurchase. Required investment in serviceability-aware ETA models before full rollout. Shipped to metros only; tier-2 rollout blocked on ETA model v2.',
    year: 2025,
    url: 'internal://experiments/listing-eta-promise',
  },
  {
    title: 'PRD: Live Order Tracking with Courier Map',
    abstract:
      'Real-time map view for last-mile tracking. Support tickets tagged "where is my order" are 34% of all tickets; hypothesis is that map tracking cuts WISMO contacts 20%+. Costs: courier-partner API integrations and location-polling infra. Secondary hypothesis: tracking-page dwell time is a re-engagement surface for cross-sell carousels, worth an estimated 0.5% incremental orders.',
    year: 2024,
    url: 'internal://prd/live-order-tracking',
  },
  {
    title: 'Experiment Readout: Exit-Intent Coupon Modal on Web Checkout',
    abstract:
      'Desktop-web exit-intent modal offering 5% off tested on 300k checkout sessions. Checkout completion +2.4%, but 22% of converted users were judged likely-to-convert-anyway by a propensity model, making true incrementality ~1.1%. Coupon-hunting behavior emerged within 3 weeks (deliberate exit-mouse movements). Recommendation: target only low-propensity sessions; sunset blanket variant.',
    year: 2024,
    url: 'internal://experiments/exit-intent-coupon',
  },
  {
    title: 'PRD: Seller Ratings Decomposed into Delivery, Quality, Accuracy',
    abstract:
      'Replace single star rating with three facets: delivery speed, product quality, description accuracy. Analysis of 2M reviews shows 61% of 1-star ratings on good products cite logistics, unfairly punishing sellers. Faceted ratings should improve buyer trust calibration and seller diagnosability. Risk: added rating friction cutting review volume; mitigate with one-tap facet chips.',
    year: 2025,
    url: 'internal://prd/faceted-seller-ratings',
  },
  {
    title: 'Experiment Readout: Video Reviews Autoplay in Feed',
    abstract:
      'Muted autoplay of buyer video reviews on feed cards, tested on 1.1M users. Session length +6%, PDP visit rate +4.5%, but order conversion flat and data consumption complaints rose in low-bandwidth cohorts. Wifi-only autoplay variant kept most engagement gains with near-zero complaints. Learning: engagement lift does not automatically translate to orders; video best deployed on PDP, not feed.',
    year: 2025,
    url: 'internal://experiments/video-reviews-autoplay',
  },
  {
    title: 'PRD: Buy-Now-Pay-Later Eligibility Pre-Check at Cart',
    abstract:
      'Show pre-approved BNPL limits at cart entry instead of at payment page. 18% of payment-page drop-offs occur at BNPL application friction. Hypothesis: moving eligibility upstream lifts checkout completion 2-4% for credit-constrained cohorts. Compliance constraints: soft credit pulls only, explicit consent copy. Guardrail metrics: default rate by cohort, payment-mix shift away from prepaid.',
    year: 2025,
    url: 'internal://prd/bnpl-precheck',
  },
  {
    title: 'Experiment Readout: Personalized Category Reordering on Homepage',
    abstract:
      'Reordered homepage category tiles by per-user purchase affinity (n=3M). Category CTR +9.8%, downstream order lift +1.2%. Losers: discovery of new categories fell 14% for heavy users, a long-term monetization concern. Hybrid variant pinning 2 exploration slots recovered most discovery loss while keeping 80% of the CTR gain. Shipped hybrid; monitoring quarterly category-breadth cohort metric.',
    year: 2024,
    url: 'internal://experiments/homepage-category-reorder',
  },
];
