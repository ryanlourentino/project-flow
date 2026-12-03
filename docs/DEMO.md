# Demo script: "One site, one machine, two contractors"

Live demo of Project Flow, about 7 minutes. Start from a fresh database (`docker compose down -v`, then
`docker compose up --build`) and open http://localhost:3000. Use two browser windows (or one normal and one private
window) so two people can be logged in at once.

## Accounts

| Role | Username | Password |
|---|---|---|
| Contractor A | `central_hardware_03028108` | `changeme-03028108` |
| Contractor B | `premier_construction_19549147` | `changeme-19549147` |
| Material supplier | `superior_foundations_99_28001683` | `changeme-28001683` |
| Rental partner | `atlas_foundations_51794209` | `changeme-51794209` |
| Admin | `admin` | `admin1234` |

## The story

Contractor A is building an apartment block and needs materials and a motor grader. Contractor B needs the same
grader in the same week. The grader's owner has only one machine.

| Scene | Who | What to do | What to say |
|---|---|---|---|
| 1. Look around | Visitor | Open `/`: live numbers, who it is for, categories. Click **Sign up** and show the form (do not submit) | "Project Flow brings materials and equipment suppliers together with contractors." |
| 2. Compare and order | Contractor A | Categories > pick a material > see every seller, cheapest first. Add it to the cart. Note the yellow "Don't forget" box. Open **Projects**, create a project. Add the Atlas Foundations **Motor grader** with start and end dates. Check out for the project | "Prices are compared in one place; the reminder suggests what is usually forgotten; the cart becomes one order per seller." |
| 3. Double booking | Contractor B | Open the same Motor grader, pick the same dates: the page says it is booked and from which day it is free. Try again with free dates and it works | "The fleet is one machine. The system checks every day, so two sites cannot get the same machine." |
| 4. Seller answers | Supplier, Rental partner | **Orders**: accept the line, set a delivery date, mark Dispatched / On site. Show the contacts that appear only after accepting | "Contacts stay hidden until the seller says yes." |
| 5. Stock | Supplier | **Stock**: change a price and a stock number in the table, see the marked rows, press Save. Mention CSV and the Stock API page for a seller's own system | "A supplier updates all prices in one table, or from their own software through an API key." |
| 6. Receipt scan | Contractor A | Project page > Documents: upload a receipt photo that shows an order number and a total, with OCR ticked. Show the found date and total, the automatic link to the order, then search for a word on the receipt | "The text is read on our own server, so it works without internet." |
| 7. Finish | Contractor A, Admin | Confirm Received, rate the seller (stars). Admin: **Orders & commission** shows the platform's commission | "The platform earns 2% on materials and 10% on rentals once the seller accepts." |

Tip for scene 6: a photo of a printed page with "Order No: <number>", "Date" and "Total" lines works well.

## How the example story from the course maps to Project Flow

| Course example (RFQ story) | In Project Flow |
|---|---|
| a) Supplier posts products and prices, can CRUD them | **My Products** (create, read, update, delete) and the **Stock** page / Stock API |
| b) Contractor builds a list of products to buy; create, read, update, delete before sending | **Cart** (add, change quantity, remove) before **Checkout**; a pending order can be cancelled |
| c) Supplier receives the request and decides how to answer | **Orders (seller)**: accept or decline each line with a reason, planned delivery date |
| d) Contractor decides which supplier to use | Offers are compared by price on the category and product pages before ordering; ratings help later choices |

Our model is a marketplace with listed prices, so we tell a marketplace story (price comparison, cart, orders)
instead of RFQ, as the assignment allows.
