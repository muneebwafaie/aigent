# Retail and service platform

A platform for retailers and service businesses. Clothing shops and salons are the reference businesses. The pilot covers Basic, with both higher tiers due before full public launch.

## Language

**Retailer**:
The business using the platform to sell merchandise and manage inventory.

**Shopper**:
The person buying merchandise from a retailer. Shoppers do not create accounts on the platform.
_Avoid_: Customer when it is unclear whether this means the retailer or the shopper.

**Customer record**:
One business's history of a person's orders, appointments, inquiries and recorded spending. It gives the owner a view across channels without requiring the person to create an account.

**Basic tier**:
The entry-level subscription for one self-service website on a platform subdomain and one physical location. It includes a selection of templates, WhatsApp ordering, online inventory, forms and appointments without online prepayment.

**Assisted onboarding**:
Initial setup help included in higher paid tiers. Platform support prepares drafts for the owner to review and approve before publication.

**Free trial**:
The 14-day Professional offer planned for public launch. A business can publish and accept real transactions without providing subscription payment details, with a reduced notification allowance and no assisted onboarding.

**In-store sale**:
A sale made at a retailer's physical shop.
_Avoid_: Offline sale, which can be confused with operation without internet.

**Transaction source**:
Where a sale or appointment originated, such as the website, a walk-in, a phone call or a WhatsApp conversation. Payment at pickup leaves the original source unchanged.

**Payment method**:
How the customer paid, such as cash, UPI or card. The same payment method can occur across multiple transaction sources.

**External receipt**:
An immutable owner record of money received outside the platform. Basic order receipts record the full accepted total in integer INR paise, with the payment method separate from the original transaction source. Recording a receipt changes neither fulfillment nor stock.

**External refund**:
An immutable owner record of approved money returned outside the platform, backed by an original external receipt. Gross collection stays intact; refunded and net collected amounts are shown separately. Approval or recording never releases or restocks merchandise.

**Order cancellation request**:
A shopper request through a scoped private link for the owner to confirm or decline. A confirmed cancellation releases accepted, unfulfilled commitments without adding online allocation; fulfilled merchandise requires a separate explicit sellable return restock.

**Merchandise return**:
An owner-approved return of actual quantities from previously fulfilled saved lines, classified as sellable or unsellable. Approval and refund recording do not restore online allocation. Only an explicit owner restock of received sellable units adds allocation; an explicit unsellable disposition closes damaged returned quantities without restoring stock.

**Order money review**:
An explicit owner financial decision for the current received return quantities and any confirmed cancellation on a paid order. Approving an actual refund amount or recording a reasoned no-further-refund outcome completes that review. Goods disposition never completes money review; later returned quantities reopen it. Approval is separate from recording money actually returned.

**Order fulfillment**:
The owner's explicit confirmation that all accepted merchandise has been handed over. It consumes the saved quantities from both total online allocation and committed stock atomically; it does not record payment or make sold units available again.

**Offline operation**:
Use of the software without an internet connection. This is a future requirement, outside the first release.

**Online assortment**:
The merchandise a retailer chooses to offer through the website. Onboarding should make entering this entire selection easy, rather than optimize only for publishing one product.

**Online stock allocation**:
The quantity of merchandise a retailer sets aside for online sales. Basic-tier retailers are responsible for maintaining these quantities separately from stock available for in-store sales.

**Unified inventory**:
One stock count per variant shared by the shop and the website. A recorded sale in either channel reduces what remains available to both.

**Committed stock**:
Units claimed by accepted orders and unavailable to competing requests. Owner stock edits and reviewed import allocations must preserve these commitments. Saving a request or opening WhatsApp commits no stock.

**Stock movement**:
A change in a variant's stock quantity and the reason for it, such as a sale, restock, return, damage or correction.

**Order request**:
A shopper's selected products, sizes, and quantities saved before a WhatsApp handoff. A request does not reserve stock until the retailer accepts it in the dashboard, subject to an availability check; payment arranged through WhatsApp is recorded separately.

**Product**:
A merchandise listing that groups its purchasable variants, such as a linen shirt sold in several sizes and colors.

**Variant**:
A purchasable combination of product options, such as medium and blue. Each variant has its own stock quantity; it can use the shared product price or an overridden price.

**Template**:
A starting website design that differs in layout and styling while sharing underlying product capabilities with other templates. Businesses can add, remove, and reorder predefined sections and change content, colors, and fonts; the initial direction is roughly 8 to 10 templates.

**Standard delivery fee**:
A delivery charge set by the retailer for its delivery coverage. Delivery outside that coverage requires approval and agreement on any revised fee before payment.

**Delivery quote**:
The retailer's explicit approval of an exceptional delivery address with a proposed delivery fee and full INR total. A quote does not accept the order or commit stock. Its fee becomes final only when the shopper agrees to that exact proposal through the private order link; WhatsApp navigation is not agreement.

**Order**:
The shared record of merchandise requested or purchased, shopper details, delivery arrangements, and total. WhatsApp communication and gateway payment relate to this record; order status and payment status are separate.

**Appointment**:
A reservation of staff time or slot capacity for one visitor receiving one listed service of a business-controlled duration. Basic bookings confirm immediately without prepayment or phone verification; a priced service can be paid externally and recorded separately. Higher-tier prepaid bookings confirm after successful payment against a temporary hold. Salons are the reference customer, not a restriction on this model.

**Appointment attendance**:
The confirmed, completed, cancelled or no-show outcome of an appointment, independent of payment. Completed and no-show records retain any remaining protected after-buffer; cancellation releases protection.

**External appointment receipt**:
An owner's record of money already collected outside the platform for an appointment's full saved INR price, with its payment method independent of transaction source.

**External appointment refund**:
An explicit owner-approved record of the full receipt amount already returned outside the platform. It is separate from cancellation and retains the original receipt for reporting.

**Staff-based scheduling**:
An appointment model in which availability is based on a particular eligible staff member's calendar. The visitor can choose a staff member or any available staff member.

**Capacity-based scheduling**:
An appointment model using one shared concurrent-capacity pool across services, without requiring staff records or visitor staff selection. Each appointment or active payment hold consumes one unit throughout the service and its after-buffer. Each business initially chooses either this model or staff-based scheduling.

**Service duration**:
The fixed length of a listed service, set by the business owner using a business-wide default or per-service override. This is the appointment length shown to the visitor.

**After-appointment buffer**:
Owner-configured protected time following a service, using a business-wide default or per-service override. It affects availability and capacity without extending the visitor-facing service duration.

**Visitor change cutoff**:
A business-wide number of elapsed minutes before an appointment's current start. Visitors may cancel or reschedule the same service through a private link strictly before that deadline. At the deadline and afterward, changes require owner handling.

**Start-time spacing**:
The business-configured interval between candidate appointment starts. It is independent of service duration; only starts satisfying availability and capacity rules can be booked.

**Bookable staff member**:
A person whose availability and eligible services can be used for appointment scheduling. Dashboard access is separate and is restricted to the owner on Basic.

**Stock reservation**:
A temporary hold on variant quantities when gateway payment begins. It prevents those units being committed elsewhere, becomes committed stock on successful payment, and releases on payment failure or expiry; carts alone do not create reservations.

**Form submission**:
Information a visitor sends through a business's configured form for review in the dashboard. It does not by itself create an order or reserve an appointment.
