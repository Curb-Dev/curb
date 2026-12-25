<!-- Writing rules, the facts this page must keep, and the markdown subset it may use: DOCS_STYLE.txt at the repository root. -->

# CURB documentation

CURB is a token launchpad on Base. Anyone can launch a coin priced against ETH, USDC, another coin such as cbBTC
or VIRTUAL, or a tokenized stock such as NVDAc. Each launch trades on its own bonding curve until it raises its
graduation threshold, then moves into a Uniswap v4 pool whose liquidity is locked forever. The creator picks
a trading tax of 1% to 5%; the platform takes a share of it (0.50% at deployment) and the creator keeps the rest -
or gives it to the launch's holders, for good.

> **Note:** Nothing here is financial advice. A launch token can lose all of its value. Read the
> [terms](/terms) before you launch or trade. This site does not offer launching or trading to visitors in the
> United States (see [What CURB can and cannot do](#what-curb-can-and-cannot-do)).

---

## Quick start

1. **Connect.** Use a wallet on Base with a little ETH for gas. If it is on another network, the site says so
   and offers to switch - to Base only: nothing is sent on any other network.
2. **Launch.** Open [Launch a token](/launchpad). Add a name, symbol, image and links, pick a creator
   tax and who earns it - **You**, or **Holders** under **Who earns your tax** if your creator share should go to
   your holders - add a dev buy if you want one, and pick a paired asset (ETH unless you choose another). A link
   can open the form already filled in, and the form says so: a link fills only the name, the symbol, the tax, who
   earns it and the paired asset, never the creator wallet, a dev buy or slippage. Or describe the launch in a
   sentence under **Describe your launch** - "NEURON, paired with VIRTUAL, 2% tax, holder sharing" - and the form fills
   those same fields as if you had typed them. It reads your words by fixed rules, on the page: nothing is sent
   anywhere, and it never fills the creator wallet or a dev buy, whatever the sentence says. Check every field. Press **Create the launch** and confirm. Launching costs gas only, plus the dev buy if you chose one. When it is
   mined, the site takes you to your launch's page, with its swap box ready for a first trade.
3. **Trade.** Find a launch on [Launches](/) or with the search in the top bar, and buy or sell on its
   page. Each card on Launches shows the token, its paired asset, its market cap in dollars, how close it is to
   graduating and how long ago it launched; sort by newest, just bought, oldest, market cap or progress, or keep
   only the last 24 hours or 7 days of what is loaded. **Just bought** lists the launches still on their curve,
   the most recently bought first, says how long ago each was bought, and re-orders about every 15 seconds; it
   reads the buys of roughly the last hour, and a launch with no buy seen in that time comes after, newest first. You can pay with ETH on every pair: the swap box starts on ETH, and
   its asset button switches to the pair's own asset if you hold that instead. Through the CURB router, a curve buy
   with ETH is one confirmation, and a curve sale can pay you ETH too: the first time you sell a token that way
   your wallet asks twice - once to let the router move that token, then the sale - and after that once.
   After graduation a pool trade takes or pays ETH in one transaction. On a pair that is not ETH, that ETH is
   swapped through Uniswap v3, and only an ETH buy on the curve can go through Aerodrome instead (up to three
   confirmations, see [Aerodrome route](#aerodrome-route)). So where Uniswap v3 holds too little of the pair's asset
   for the amount, a sale for ETH and an ETH trade in the pool are refused before anything is sent: receive or pay
   the asset itself. On MSTRc, SNDKc and TSLAc that is nearly every such trade - their Uniswap v3 pools held from
   cents to $48 when they were listed - and their ETH buys go through Aerodrome.
4. **Claim.** If you created a launch, connect the creator wallet and press **Claim** on its page; it sweeps
   what the curve still holds for you first, and claims what every launch paying that address in that asset owes
   it. If you hold a launch that shares its fees, your share is sent to you; **Claim** on
   [Holder fees](/sharing) takes it sooner. That page lists, for your connected wallet, every token you earned
   holder fees from - earned, paid and claimable, in the pair's asset and in dollars - with the total.

Each approval the site asks for is for the exact amount of the action in front of you, with one exception: to
sell a token for ETH, it asks once to let the CURB router move that token, with no limit, so that later sales of it
are one confirmation. The router has no owner, and it moves a token only from the wallet that calls it, during that
wallet's own sale, so nobody else can use the allowance. You can revoke it at any time by setting it to zero in
your wallet or with a token-approval tool.

The site is static pages with no CURB server behind them: they read everything from Base through an RPC endpoint and
send every transaction through your wallet. One thing runs on the host: the preview shown where a token's link is
posted, which reads the token's name, logo and paired asset from Base. A token's name, image and links are stored on
chain with it. To draw a token's chart, trades and holders quickly, a launch's page first reads a copy of its past
logs that CURB's keeper publishes about every 15 minutes, checks each one against the launch, and reads the chain
itself after it; a copy that fails a check is set aside and the chain is read from the launch's start. That copy is
for display only: nothing the site sends is built from it.

A link can name another RPC endpoint (`?rpc=`), for a fork or a review. A page read through any endpoint but the
site's own says so under the top bar and sends nothing: what a transaction is built from - its minimum, its route
and the contract it goes to - would be that endpoint's word. To send, open the page without the link's endpoint.

---

## How a launch works

Every launch starts on its own bonding curve, priced in its paired asset. On the ETH pair it starts at a market cap
of about 1.65 ETH. About 73% of the supply, roughly 730,000,000 tokens, is for sale on the curve. The price starts
low, rises with every buy and falls with every sale. When the last of those tokens is sold, the price is about 14
times where it started, a market cap of about 22.7 ETH on the ETH pair, and the curve holds its graduation threshold.

Then the launch graduates, normally in the same transaction:

- a Uniswap v4 pool opens at the curve's last price, with about one threshold of the paired asset and about
  197,000,000 tokens;
- that liquidity is locked forever;
- the leftover tokens, about 73,000,000, are burned, which leaves a supply of about 927,000,000.

**A buy bigger than what is left on the curve** is filled up to the threshold, and the rest of your payment comes
back in the same transaction. When you pay with ETH, it comes back as ETH on an ETH pair and in the paired asset
on other pairs.

**Waiting.** If the move into the pool does not complete by itself, the launch shows as Waiting. It cannot be
traded until someone presses **Complete the move** on its page. The contract lets anyone do it; it costs only
gas. On Launches, a waiting launch's card has a **Graduate it** button that goes straight there.

---

## Paired assets

When you launch, you choose the asset your coin is priced against. Buyers pay in it, fees are charged in it, and
it sets the graduation threshold. The choice is permanent.

| Asset | What it is | Graduation threshold |
|---|---|---|
| ETH | Ether, held as WETH | 4.47 WETH |
| USDC | Circle's dollar stablecoin | 10,800 USDC |
| cbBTC | Coinbase-wrapped BTC | 0.132 cbBTC |
| VIRTUAL | Virtuals Protocol's token | 16,100 VIRTUAL |
| cbXRP | Coinbase-wrapped XRP | 8,150 cbXRP |
| cbZEC | Coinbase-wrapped ZEC | 8.74 cbZEC |
| NVDAc | Tokenized stock | 50 NVDAc |
| GOOGLc | Tokenized stock | 31.1 GOOGLc |
| SPCXc | Tokenized stock | 74.5 SPCXc |
| AMZNc | Tokenized stock | 42.9 AMZNc |
| MSFTc | Tokenized stock | 20.1 MSFTc |
| AAPLc | Tokenized stock | 31.5 AAPLc |
| METAc | Tokenized stock | 14.7 METAc |
| MSTRc | Tokenized stock | 83.7 MSTRc |
| SNDKc | Tokenized stock | 13.4 SNDKc |
| TSLAc | Tokenized stock | 31.5 TSLAc |

The thresholds were set in October 2026 prices, and MSTRc, SNDKc and TSLAc's in November 2026 prices, so that
every launch started at about $4,000 and graduated at about $55,000 at those prices, whatever it was paired with.
Each is fixed in its own units, so in dollars the pairs drift apart as prices move. The launch form shows the
starting market cap and the amount raised to graduate in dollars at the current price of the pair you pick.

The site no longer offers AERO for new launches. AERO moved to a new token contract in November 2026, and CURB's
AERO pair (graduation threshold 11,600 AERO) uses the old one: a pair's asset can never be changed. No launch used
it when it was withdrawn on 26 December 2026. Its factory stays in the registry, and nothing on chain stops anyone
from launching on it directly.

A launch is only as easy to trade as its paired asset: if the asset is hard to buy or sell, so is the launch, and
a launch on a thin asset may never reach its threshold. Paying ETH on a pair that is not ETH buys the asset
through Uniswap v3 or, for the ten tokenized stocks, cbXRP and cbZEC, on Aerodrome when that gives clearly more
(see [Aerodrome route](#aerodrome-route)). Uniswap can be much thinner than an asset's main market: when you pick
an asset, the launch form checks whether those routes can buy one threshold. Paying in the asset itself does not
go through them. Selling for ETH, and trading a graduated launch's pool in ETH, go through Uniswap v3 alone: on
MSTRc, SNDKc and TSLAc, whose Uniswap v3 pools hold almost nothing, those trades are made in the asset.

Every tokenized stock here sits under the same issuer policy and the same admin: picking a different stock
changes your price exposure, not who can restrict trading in it.

> **Warning:** The site shows prices and market caps in dollars, but a launch is priced in its paired asset. If
> the asset falls, the launch can fall in dollars even while its price in the asset rises. Check both: on a
> launch's page, the figure in the paired asset is in the tooltip on the price and the market cap.

Dollar figures come from each asset's Chainlink price feed on Base. Where an asset has none, they come from its
Uniswap price in ETH times ETH/USD. They are for display only. Stock feeds follow US market hours, so outside
them they show the last close.

---

## Fees

| Fee | Rate | Goes to |
|---|---|---|
| Trading tax, on every buy and sell | 1% to 5%, set by the creator at launch | Split in two, below |
| Platform share of the tax | 0.50% at deployment, 0.80% at most | The platform |
| Creator share of the tax | The rest, at least 0.20% | The creator, or the launch's holders when it shares its fees |
| Pool LP fee, pool trades only | 0.05% | The pool's liquidity, mostly the locked position (its fees go to the creator, or to the holders) |

**Launching costs gas only.** There is no launch fee.

The tax is charged in the paired asset, on the curve and in the pool: it comes off what you pay when you buy, and
off what you receive when you sell. On the curve it is the whole trading fee. In the pool, the 0.05% LP fee and
price impact come on top; and a holder who trades through liquidity of their own in a narrow range of the pool (a
range order) pays no tax on that side, a Uniswap v4 limitation CURB accepts. Paying or receiving ETH on a pair
that is not ETH also passes through Uniswap or Aerodrome pools
between ETH and the paired asset, which charge their own fees and move their own prices. Some of those pools are
shallow: the site compares what that swap pays with the market price from Chainlink, warns above 5% and strongly
above 15%, and sends nothing when it would pay more than half below it, or when the price cannot be read to
compare - pay or receive the paired asset itself, or trade a smaller amount. Gas is extra.

The platform share can never be more than 0.80%; a change is announced 24 hours ahead and applies only to
launches created after it, because every launch keeps the terms in force when it was made.

---

## Creator earnings

Your share of the tax builds up from the first trade, in the paired asset. Press **Claim** on your launch's page
with the creator wallet to collect it, whether it was earned on the curve or in the pool; on an ETH pair you are
paid in ETH, and your wallet may ask you to confirm more than once. The 0.05% LP fee earned by the locked position
is not part of Claim, and the site has no button for it: anyone can collect it on the launch's lock contract, for
example from a block explorer, and it goes to the creator wallet (see [Functions](#functions)) - or to the holders,
once the launch shares its fees.

### Creator dashboard

[/creator](/creator) shows every launch the registry names your wallet the creator of: its volume, trades, new buyers
per day, holders at each day's end, traders who came back on another day, the busiest hours of the week (UTC), what it
earned you and what holder sharing has paid its holders. Any creator's address can be looked up there.

- **Claimable** is read from the chain when the page opens, per paired asset: the fee escrow and the hook keep one
  balance for each asset you are paid in, however many launches paid into it, so it is counted once. Claim it on any
  of that asset's token pages.
- **Trading figures** come from the site's history index, which runs every quarter of an hour; the page says the block
  they reach. Holders leave out the curve, the pool and the platform's own contracts.
- **Dollar figures** use each asset's price now. An asset with no price feed is shown in its own units.
- **Share your stats** draws the dashboard's own figures as an image to download or post.

### Portfolio and watch list

[/portfolio](/portfolio) shows the Curb tokens a wallet holds with their value now, the holder fees they earned it
(claimed on [Holder fees](/sharing)), and the tokens it launched. Nothing on it asks for a signature.

Press ☆ beside a token to watch it. The list is kept in this browser only: it is not sent anywhere, and the pages read
the same data whatever is on it. For a watched token you can turn on **Notify me**: while a Curb tab is open, the
browser tells you when it reaches its graduation target, graduates, nears graduating (90%), or moves in price by the
share you pick. Your browser asks your permission first.

---

## Communities

A launch's page has a section bar: **Trade**, **Community**, **Updates**, **Rewards**, **Holders** and **Proposals**.
A section with nothing in it is hidden, and each has its own address (`/token/0x…#updates`).
[Communities](/communities) lists every launch whose creator has posted. Chat stays on each project's own channels.

- **Who posts.** Updates, links, the pinned note and polls come only from the wallet the registry names the launch's
  creator. Anyone can put something on chain and address it to a token; the site shows no one else's.
- **Where posts live.** Each post is a transaction from the creator's wallet to the Ethereum Attestation Service
  (EAS), which every OP Stack chain carries at `0x4200000000000000000000000000000000000021`. There is no
  server, no sign-in and no account. A post costs a small network fee. It cannot be edited or deleted; a new post
  follows the old one.
- **Links that link back.** A link reads **Links back** when the other side also shows the token's address:
  - **X:** a post by that same account, whose link you give with the account.
  - **Telegram:** the channel's description, or a post in the channel that you link.
  - **Website:** the page itself, or `https://your.site/.well-known/curb.txt`.

  Curb's index checks a link within the hour of seeing it, then again every week, and shows the date of the last
  check beside the badge. Read and not showing the address, a link reads **No link back**; when the other side
  could not be read, it reads **Not checked** and is tried again within the hour - an earlier result stands until
  a read says otherwise. The badge says what the other side showed, not who runs it.
- **Polls.**
  - Polls are non-binding: the result changes nothing on chain.
  - A vote is the holder's own transaction. It weighs the holder's balance at the block before the poll was posted,
    so tokens bought afterwards do not count, and a wallet that held none counts for nothing.
  - A voter's last vote before the poll ends is the one counted.
  - A poll runs between one hour and thirty days.
  - The page counts every poll again from the chain each time it opens; anyone can do the same.

---

## Holder sharing

A creator can give their whole creator share to the launch's holders, for good: by choosing **Holders** under
**Who earns your tax** when launching, or with **Enable holder sharing** on the launch's page later. Nobody can turn it off, CURB included.

- The creator share becomes 0%. The holders get it, on the curve and in the pool, plus the locked position's LP
  fees.
- What the creator earned before stays theirs to claim. The LP principal stays locked forever, as on every launch.

**Who gets what.** About every hour, CURB's keeper splits what the launch's distributor received among everyone who
held the token, by how much each held and for how long, and publishes the split. The creator's own tokens earn like
anyone's. Pools, the curve, the lock and CURB's contracts are left out, so tokens held through them, including
claims inside Uniswap v4, earn nothing. At most 2% of each payout covers the keeper's gas; the cap is in the
contract.

**The safety hour.** Every payout waits one hour before it pays, and in that hour any of CURB's vetoers - the CURB
multisig, a second CURB Safe and CURB's guardian, a separate service that recomputes every payout - can stop it. The
multisig or a vetoer can also freeze publishing, which holds every waiting payout. A distributor never pays out more
than it received.

**Getting paid.** Shares are sent automatically once they are worth the gas (about $0.05 or more); a smaller share
builds up until it is. You can claim yours on [Holder fees](/sharing) at any time, and it never expires. If a
paired asset's issuer blocks your address, your share waits, and you can claim it to another address of yours on
the launch's holder details (its page with `#holders` at the end of the address).

**Checking it.** Every payout's file is public and its sha256 is on chain. **Check the payout files yourself** on
the launch's holder details (its page with `#holders` at the end of the address) fetches a file from this site or IPFS, checks its
hash, rebuilds its Merkle tree, adds up what it allocates, checks the keeper's 2% and finds your leaf and proof;
[Holder sharing contracts](#holder-sharing-contracts) has the command that recomputes a payout from the chain. The
holder details warn about any change announced to the roles behind its payouts (a new publisher or keeper payee,
removing a vetoer, ending a freeze: each waits 48 hours, then anyone may carry it out within 7 days). The
distributor versions a creator may switch to are the ones the catalog approves; a new one waits 7 days after it
is proposed, and retiring one stops only new switches to it.

**What CURB cannot do:** turn sharing off, withdraw a distributor's funds, pay out more than it received, or take
more than 2% for gas. CURB does compute the split, so holders rely on it: anyone can check every split, and CURB's
vetoers can stop one. Payouts also need CURB's keeper to keep publishing them: nobody else can, and if it stopped,
what arrived after the last payout would wait in the distributor, unpaid - it never expires. The whole list is
under [What CURB can and cannot do](#what-curb-can-and-cannot-do).

---

## Dev buy

A dev buy is an optional first purchase made inside the launch transaction, so nobody can buy before it. You pay
it in the paired asset, it pays the same tax as any buy, and the tokens go to the creator wallet. The form takes
it as an amount or as a percentage of the supply. Moving a community from a token on another launchpad?
[Move a community](/migrate) takes a snapshot of its holders and makes the airdrop file for your own Safe.

- A dev buy can get at most 20% of the 1,000,000,000 minted, 200,000,000 tokens. The limit is on the tokens, so it
  is the same on every pair. In the paired asset it is about 0.42 WETH on an ETH pair, a little more at a higher
  tax because the tax comes off the payment first. The form shows the maximum for your pair and tax and does not
  send more. After graduation 200,000,000 is about 22% of the roughly 927,000,000 left, which is how the holders
  list shows it.
- The limit covers only the dev buy. The curve is open to everyone as soon as the launch exists, so a creator can
  buy more in the same block.

> **Tip:** Before you buy a launch, look at its holders list and how much the creator wallet holds.

---

## What is permanent

Fixed for each launch when it is created, and not changeable by anyone, CURB included:

- the token's name, symbol, image, description, links and its 1,000,000,000 supply;
- the creator wallet, which receives the creator's fees and owns the locked liquidity - its fees can be switched
  to the launch's holders once, and that switch is for good;
- the paired asset and the graduation threshold;
- the tax, the platform's share of it and the address that share goes to;
- the 0.05% pool fee and the lock, which is forever.

The token has no owner: nobody can mint more of it, pause it or block its holders. The paired asset's issuer can
still restrict its own token; see [Risks](#risks).

**Liquidity is locked forever.** When a launch graduates, its pool position goes into a lock contract that has no
unlock date and no withdrawal. Nobody can take the liquidity out - not the creator, not CURB, not anyone, at any
time. The lock only collects the position's LP fees, for the creator wallet or, once the launch shares its fees, for
its holders (see [Functions](#functions)).

**What can change** is under [What CURB can and cannot do](#what-curb-can-and-cannot-do); none of it changes the
list above for a launch that exists.

---

## What CURB can and cannot do

**Nobody can, CURB included:**

- withdraw or recover the funds, or upgrade the contracts that hold them: what a curve, a lock, a fee escrow, the
  hook or a holder distributor holds leaves only by their fixed rules, as a trade, a graduation, a payment to
  whoever is owed or a holder payout;
- unlock the liquidity, which is locked forever;
- change a launch's fees: its tax, the platform's share, the address that share goes to and the pool fee are
  fixed when it is created.

**Holder payouts** are time-weighted, and anyone can recompute each one from the chain (see
[Holder sharing contracts](#holder-sharing-contracts)). The distributor checks a payout's totals, not each
holder's line, so holders rely on CURB to split it rightly.

**What CURB can do:**

- **Publish payouts.** CURB's keeper is the only publisher; there is no backup publisher today. The CURB multisig
  can remove the publisher at once, and name a new one 48 hours after announcing it, but not while publishing is
  frozen. While nobody publishes, what a distributor received after its last payout waits there, unpaid.
- **Stop payouts.** CURB's vetoers - today the CURB multisig, a second CURB Safe and CURB's guardian - can stop a
  payout in its hour, and the multisig or any vetoer can freeze publishing. A freeze holds every waiting payout,
  which a vetoer can then stop at any time, until it is lifted; the multisig must announce that 48 hours ahead.
  Payouts already in force keep paying.
- **Change the vetoers.** The multisig adds one at once. Removing one is announced 48 hours ahead, and waits for
  the hour of the latest payout to end.
- **Change who receives the keeper's gas share** (at most 2% of each payout), 48 hours after announcing it.
- **Change the platform's share** (at most 0.80%) **and the address that receives it**, for launches created
  later, 24 hours after announcing it.
- **Add a paired asset**, at once.
- **Run the sharing catalog**, the list of distributor versions a creator may switch to: a new version waits 7
  days; retiring one, or choosing the one the site offers first, is at once. Neither changes a launch that
  already switched.
- **Pay a curve's pending fees** straight to the platform and the creator, at any time - the way out when an
  issuer blocks the fee escrow (see [Functions](#functions)).

The multisig can cancel a change it has announced, hand its powers to a new owner, who must accept them, or give
up a contract's owner powers for good.

**What the site can do:** hide a launch or a paired asset from its own pages. Trading, claims and payouts on
chain go on as before, and a hidden launch's own page still opens.

**What the site does not offer:** launching, trading or completing a launch's move to visitors in the United
States and its territories. For them every page says so under the bar, and the launch form and the swap box send
nothing; reading every page, connecting a wallet, claims and holder sharing work as anywhere else. The site goes
by the country its host reads from the visitor's connection, and where it reads none, it does not send those
either. This is the site's choice only: the contracts on Base are open to anyone, and nothing on chain changes.

**One limit of the pool:** in a graduated pool, a holder who trades through a range position of their own pays no
tax on that side (see [Fees](#fees)).

---

## Risks

- **Total loss.** A launch token can go to zero. Trading may never happen.
- **Concentration.** A maximum dev buy gets 20% of the 1,000,000,000 minted, about 22% of the roughly 927,000,000
  left after graduation, and a creator can buy more in the same block.
- **The paired asset.** Its price moves your launch's dollar value, and a thin asset may keep a launch from
  filling.
- **Issuers.** Tokenized stocks and wrapped coins are issued by others, not CURB. An issuer can block an address
  or pause its token, which can stop trading, graduation and claims for launches paired with it. The site sends
  no buy into a launch whose graduation such a block would stop. A launch token gives no claim on any share or
  company.
- **Waiting.** Between reaching the threshold and the move into the pool, nothing can be traded.
- **Keys.** A creator's fees and locked position belong to the creator wallet. A lost key cannot be recovered.
- **Dollar figures** are for display only. Nothing trades at them.
- **Holder sharing.** CURB's keeper computes each split off chain. The contracts cap what it can do; anyone can
  check every split, and CURB's vetoers can stop one within its hour, but a wrong split nobody stops would pay
  holders wrongly.
- **Smart contracts** can have bugs. They have been reviewed in house only.
- **No upgrade.** Nothing in the contracts can be upgraded or reversed, nothing can be paused but the publishing of
  holder payouts, and no admin can recover funds. A bug in a contract every launch shares would affect launches
  that already exist. The CURB multisig can add a new paired asset at any time, effective at once; it cannot
  change an existing launch.
- **Future terms.** The platform share can change for new launches, within 0.80% and after 24 hours' notice.

---

## FAQ

### Can the creator take the liquidity?

No. The graduated pool's liquidity is locked forever, and nobody can withdraw it. The creator cannot mint tokens,
pause trading, block holders or take the curve's funds, but can sell tokens they hold like anyone else. Check the
creator's holdings before you buy.

### Can the fees on a launch change?

No. The tax, the platform's share and the pool fee are fixed when a launch is created. A change to the platform
share applies only to launches created after it.

### Why was my trade refused?

The message at the top of the screen says why. The usual reasons:

- the price moved more than your slippage setting allows;
- the launch is Waiting (see [How a launch works](#how-a-launch-works));
- the curve is full, so selling to it is closed until the move into the pool;
- a pool buy could only have been partly filled;
- a Uniswap pool on the route cannot take the whole amount;
- the price or route changed between the quote and the press;
- the issuer of a tokenized stock has restricted your address;
- your balance is too small;
- you are visiting from the United States, where the site does not offer trading.

### Why did my wallet ask me to confirm twice?

Most trades are one confirmation. These are two:

- the first time you sell a token for ETH: once to let the CURB router move that token, then the sale;
- a trade that spends a token when your current allowance is short: an approval for the exact amount first;
- paying ETH on a tokenized stock, cbXRP or cbZEC when the swap on Aerodrome gives clearly more: up to three - the
  swap, an approval for exactly what it delivered, and the buy. If the buy does not happen you keep what the swap
  delivered, and the launch's page offers **Buy with it** and **Sell it back**.

Where the site cannot use the CURB router, the trade says so and takes the longer way: paying ETH on a pair that
is not ETH is a swap and then the buy; on an ETH pair a buy wraps your ETH first, then approves and buys, and the
WETH the curve pays is unwrapped into ETH straight after. A sale on a pair that is not ETH then pays the pair's asset only. If you decline the unwrap you keep WETH,
and **Unwrap to ETH** on the launch's page converts it later.

### Can I change my token's name, image or links later?

No. They are written into the token when it is created, and there is no way to change them. What you can add
later is on the launch's page: links, a pinned note, updates and polls, posted from the creator wallet (see
[Communities](#communities)).

### Can I launch for someone else?

Yes. Put their address in **Creator wallet** under **Advanced**. They receive the creator fees, the dev buy's
tokens and the locked position's LP fees; you pay gas and any dev buy. The address cannot be changed later;
only its fees can be switched to the holders, once.

### Is $CURB live?

Yes. $CURB, the platform's own token, launched on Base on 16 October 2026 as the platform's first launch, paired
with ETH: `0xf8bdCD06F7a5939c8b2340E27419FaCDF16A407e`. Any other token using the name is not ours. Its supply of
1,000,000,000 went onto its curve at launch, like every launch's: no team allocation, no presale, no airdrop and
no dev buy. Its tax is 1%, all of it to the platform's treasury, which is its creator wallet; holder sharing is
off. Holding it gives no vote and no claim on the platform's income. The platform's treasury policy, decided on
22 September 2026, is to spend 80% of its fee income buying $CURB and burning it, and 20% running the platform.
That is a policy carried out by hand when enough has built up, not something the contracts do, and no burn has
happened yet. See the [$CURB page](/curb).

---

## Developers

This part is for integrators. It describes the contracts as written. Amounts are in the paired asset's own units
unless it says otherwise, and bps means basis points (100 bps is 1%).

### Contracts

Shared by every launch:

- **LaunchRegistry** lists the factories and the launches, and keeps each launch's write-once record.
- **Graduator** moves a full curve into its pool and locks the position.
- **FeeHook** is the Uniswap v4 hook on every pool. It charges the tax in the pool and holds the platform policy
  for future launches.
- **LaunchLens** is read-only: one launch's state, or a page of launches.
- **SharingCatalog** lists the holder distributor versions a launch may switch to (below).

One set per paired asset:

- **CurbLaunchFactory** creates launches. It fixes the supply, threshold, pool settings and launch fee.
- **FeeEscrow** holds swept curve fees until each owner claims them. It has no owner.
- **FeePolicy** publishes the deployment's fee terms. It has no owner and no setters.
- **PonsV2BuybackVault** is deployed with each factory (`buybackVault()`). Buyback is off for every launch, so
  nothing is ever paid into it.

One set per launch:

- **CurbLaunchToken**, a plain ERC-20 with 18 decimals and 1,000,000,000 tokens minted once to the curve. No
  owner, no further minting, no pause, no blacklist, no transfer hook. Holders can `burn` their own tokens.
- **PonsV2BondingCurve**, the launch's curve.
- **PositionLock**, created at graduation. It holds the pool position forever and has no owner.

And one for every pair, which the site trades through: **CurbRouter**, below. Holder sharing adds a
**HolderDistributorFactory** per version, and one **HolderFeeDistributor** per launch that shares, described in
[Holder sharing contracts](#holder-sharing-contracts).

### Functions

**Launching.** `CurbLaunchFactory.launch(cfg)` is open to anyone and costs gas only: `launchFee()` is 0 on every
CURB factory, and a launch that sends ETH is refused. `cfg` is a tuple of these fields, in this order: `name, symbol, tokenUri, salt,
quoteRefundTo, totalTaxBps, devBuy, creatorWallet, expectedPlatformBps, expectedPlatformRecipient,
holderShareFactory`.

- `totalTaxBps` is 100 to 500.
- `devBuy` is the amount of the paired asset the first buy spends, and must be below `graduationThreshold()`
  (`DevBuyTooLarge`). The tokens it receives may be at most `MAX_DEV_BUY_BPS` (2,000 bps, 20%) of the supply, or
  the launch reverts with `DevBuyAboveShare`. The caller approves the factory for it; the tokens go to the creator.
- `creatorWallet` of zero means the caller. The creator receives the curve's creator fees and the pool's, and is
  the lock's beneficiary. It cannot be changed; its income can be switched to the launch's holders once (below).
- `expectedPlatformBps` and `expectedPlatformRecipient` are what `currentPlatformPolicy()` returned. If either
  has changed by the time the launch is mined, it reverts with `PlatformPolicyMoved`.
- `quoteRefundTo` receives any paired asset left over at graduation, normally none.
- `holderShareFactory` of zero launches without holder sharing. Otherwise it must be a distributor factory the
  `SharingCatalog` approves (`recommended()` is the one the site uses): sharing is then switched on inside the
  launch, before the dev buy, so the dev buy's tax already goes to holders. An unapproved one reverts the launch
  with the Graduator's `FactoryNotApproved`.

**The curve.** `buy(quoteIn, minTokensOut, recipient)` after approving the curve for `quoteIn`, and
`sell(tokensIn, minQuoteOut, recipient)`. A buy that would pass the sellable supply (`sellableTokens()`, about 73%) is trimmed and the unspent part
is refunded to `msg.sender` in the same call; `minTokensOut` is checked as a price, so a trimmed fill still has
to meet it. Selling closes once `readyToGraduate()` is true. The curve pays and refunds in the paired asset, so on
an ETH pair it pays WETH. Reads: `getReserves()`, `realQuoteReserve()`, `graduationThreshold()`,
`sellableTokens()`, `readyToGraduate()`, `graduated()`, `phantomQuote()`. The curve prices as if it already
held `phantomQuote()` of the paired asset (a virtual reserve that is never paid out, about 37% of the threshold),
so it starts at phantomQuote ÷ 1,000,000,000 per token and ends at about 14 times that.

**Graduation.** It runs inside the buy that takes the last sellable token. If that attempt fails, anyone can call
`Graduator.graduate(launchToken)` (the factory has the same passthrough). If an issuer has blocked the fee
escrow, `Graduator.rescueCurveFees(launchToken)` pays the curve's pending fees straight to the platform recipient
and the creator, and graduation can then complete. The curve's creator-fee recipient and the platform recipient
can call it at any time. Anyone else only once the launch has sat full and ungraduated for `RESCUE_DELAY()` (one
hour) after `Graduator.noteReady(launchToken)` recorded it so - anyone may make that note, and `readySince(launchToken)`
reads it; before then the call reverts with `RescueNotOpenYet(caller, opensAt)`, `opensAt` zero while nobody has
noted it. Full alone is not enough because the buyer who fills a curve can starve its automatic graduation in the
same transaction; for the hour after the note, anyone can complete the move instead. Graduation opens the pool
at the curve's last price (fee 500, which is 0.05%, tick spacing 10, the FeeHook), mints a full-range position,
locks it forever, refunds leftover paired asset to `refundTo` and burns the leftover tokens.

**The pool.** Its key is the two currencies in address order, fee 500, tick spacing 10 and the FeeHook;
`LaunchLens.launchState(token).poolKey` returns it. Swaps must be exact-input (`ExactOutputNotSupported`), and a
buy the pool could only partly fill reverts (`PartialFillNotSupported`).

**Claiming.** `FeeEscrow.claimToken(asset)` and `FeeHook.claim(asset)` pay the caller what it is owed in that
asset, across all its launches on it. There is no claim on someone else's behalf.

**The lock.** `Graduator.lockOf(token)` gives a graduated launch's PositionLock (zero before graduation; it is
also the `lock` in its `Graduated` event). The lock has no unlock time and no withdrawal. On the lock,
`feeRecipient()` is where its LP fees go: the beneficiary (the creator wallet), or the launch's distributor once
its holder sharing is on - read live, with no setter. `claimFees()` can be called by anyone: it collects the fees
into the lock and pays them to `feeRecipient()`, or holds them for it (`held(party, i)`) when the transfer is
refused; `release(party)` pays what is held to that party. `lockedLiquidity()` is the liquidity it holds, which
never goes down.

**Reading.** `LaunchRegistry`: `launchCount()`, `launchAt(i)`, `launchSlice(start, count)`, `launchOf(token)`,
`isRegistered(token)`, `launcherCount()`, `launcherAt(i)`; a record's last field, `launchedAt`, is the time the
registry wrote it, by its own clock. `LaunchLens.launchState(token)` returns the status (0 not found, 1 Selling, 2
Waiting, 3 Graduated), curve, paired asset, creator, reserves, progress, supply and pool key, then `launchedAt`
(word 14) and the holder distributor (word 15, zero while sharing is off): 16 words, all static.
`launchPage(start, count)` returns up to 50; read the record length off the answer, as a lens from before the two
last words returns 14. `Graduator`: `lockOf(token)`, `burnedOf(token)`,
`hasGraduated(token)`. Balances: `FeeEscrow.balanceOfToken(owner, asset)`, `FeeHook.owed(owner, asset)`.

**Platform policy.** `FeeHook.platformFeeBps()` and `platformRecipient()` are what the next launch will be
created with; a launch's own values are `platformBps` and `platformRecipient` in its record. The hook's owner
changes them with `announcePlatformFeeBps(next)` or `announcePlatformRecipient(next)`, then `execute…` after
`POLICY_CHANGE_DELAY` (24 hours) and within `POLICY_CHANGE_WINDOW` (7 days), or `cancel…`. The share is capped at
`maxPlatformFeeBps()`, which is 80. Pending changes: `pendingFeeBps`, `pendingFeeReadyAt`, `pendingRecipient`,
`pendingRecipientReadyAt`.

### CURB router

`CurbRouter` trades a launch's curve in ETH in one transaction, on every pair. It has no owner, no settings, no
pause and no storage; WETH, Uniswap's SwapRouter02 and Base's B20 precompiles are constants in its code. It is
deployed with CREATE2 through the deterministic deployment proxy
(`0x4e59b44847b379578588920cA78FbF26c0B4956C`), so it has one address on Base and on any fork of it:

- address: `0xEa20C3266229a01cd0f45D9c7921a45d5b359561`
- runtime code hash: `0x25814dde01efddddcc582ba476471c80ce6de85154d1ee6a357f28cb67b37c5e`

The site sends nothing to it unless `eth_getCode` at that address hashes to that value on the chain it reads,
asked again right before each transaction to it. Otherwise it uses the longer flows: a swap and then the buy, or
approve, sell and unwrap.

- `buyWithEth(registry, token, path, minQuoteOut, minTokensOut, recipient, deadline)` is payable. It wraps the
  ETH sent, swaps it along `path` (a Uniswap v3 path from WETH to the paired asset, empty on an ETH pair) and buys
  on the curve for `recipient`. On a pair that is not ETH, `minQuoteOut` may not be 0. A refund past the threshold
  goes to the caller: ETH on an ETH pair (WETH if the caller refuses ETH), the paired asset otherwise.
- `sellForEth(registry, token, tokensIn, minQuoteOut, path, minEthOut, recipient, deadline)` takes `tokensIn` from
  the caller, which needs an allowance to the router, sells them on the curve, swaps the proceeds along `path` to
  WETH and pays `recipient` in ETH, or in WETH if it refuses ETH. `minEthOut` may not be 0.
- The curve and the paired asset are read from the registry named, which must record the token. On a tokenized
  stock pair the caller, the recipient and the router itself must each pass the issuer's sender and receiver
  policies, or the call reverts with `IssuerForbids(account, scope, policyId)` before anything moves. On a cbBTC,
  cbXRP or USDC pair none of the three may be on the issuer's blacklist for that coin (`isBlacklisted`), or it
  reverts with `BlacklistedBy(asset, account)`. These are the rules a trade by hand meets; on a sale, and for a
  recipient, the router is stricter than a trade by hand would be, so that an issuer has no reason to block it.
- It reports `BoughtWithEth(buyer, token, recipient, registry, ethIn, quoteIn, tokensOut, quoteRefund,
  ethRefund)` and `SoldForEth(seller, token, recipient, registry, tokensIn, quoteOut, ethOut, paidAsWeth)`.
- Anything sent to it outside a call stays there for good. Never use it as a launch's creator wallet or refund
  address; the site refuses it there, as it refuses WETH and SwapRouter02.

### Holder sharing contracts

**The switch.** `Graduator.enableHolderSharing(token, factory)` is the beneficiary's alone, once, one way;
`factory` must be one the `SharingCatalog` approves (`isApproved(f)`; `recommended()`). The Graduator builds that
factory's distributor for the token (`factory.deploy(token)`, at `predict(token)`), checks that it is one, pays the
creator what was pending (the curve's unswept fees, or the lock's accrued LP fees, best effort), records the switch
(`holderDistributorOf(token)`, `sharingSince(token)`, write-once) and moves the creator legs to it. The catalog,
owned by the platform's multisig, admits a new version 7 days after its owner proposes it and retires one at once;
retiring stops new switches only.

**The distributor** (`HolderFeeDistributor`, one per launch, no owner, not upgradeable) takes in the launch's fees
with `harvest()`, which anyone may call: the curve's pending fees, its escrow credit, the hook's debt and the lock's
fees. `received0()` (the paired asset; ETH and WETH together on an ETH pair) and `received1()` (the launch token)
count everything it ever took in. Payouts are cumulative Merkle roots: `active()` and `pending()` return
`(merkleRoot, contentHash, cumHolders0, cumHolders1, cumKeeper0, fromBlock, toBlock, epoch, payableAt)`. A root is
published through the factory by its publisher, waits `VETO_WINDOW` (1 hour) as `pending`, can be vetoed in that
hour, and becomes `active` on `activate()` or on the next `push`, `claim` or `payKeeper`. On chain: a pending root
is never replaced, epochs go up by one, block ranges are contiguous, totals never fall, nothing is allocated beyond
`received`, and the keeper's part of each epoch's new paired-asset allocation is at most `MAX_KEEPER_FEE_BPS` (200).

- `push(leaves, proof, flags)`: anyone; pays many leaves of the active root with one multiproof. A refused token
  transfer is skipped (`PushSkipped`) and stays claimable; refused ETH is paid as WETH.
- `claim(cum0, cum1, proof, to)`: the caller's own leaf, paid to `to` (zero means the caller).
- `paid0(a)`, `paid1(a)`, `claimable(a, cum0, cum1)`, `isExcluded(a)`, `leafOf(a, cum0, cum1)`, `totalPaid0()`,
  `totalPaid1()`, `keeperPaid0()`, `lastProposedEpoch()`; `payKeeper()` pays the factory's `keeperPayee()`.

**The leaf** is OpenZeppelin's StandardMerkleTree leaf over `["address","address","uint256","uint256"]` =
`[distributor, account, cum0, cum1]`: `keccak256(bytes.concat(keccak256(abi.encode(distributor, account, cum0,
cum1))))`, so a proof is valid on one distributor only.

**The factory** (`HolderDistributorFactory`, owned by the platform's multisig) holds the roles: `publisher()`,
`keeperPayee()`, `isVetoer(a)`, `frozen()`. `freeze()` (the owner or a vetoer) stops publishing at once and holds
every pending root; `veto` and `vetoMany` stop pending roots; `revokePublisher()` and `addVetoer(a)` (the owner)
also take effect at once. A new publisher or keeper payee, removing a vetoer and unfreezing are announced first
and can be carried out by anyone after `ROLE_DELAY` (48 hours), within `ROLE_WINDOW` (7 days): `pendingPublisher`,
`pendingPublisherAt`, `pendingKeeperPayee`, `pendingKeeperPayeeAt`, `vetoerRemovalAt(a)`, `pendingUnfreezeAt`.

**The epoch file** (`curb.sharing.epoch/1`) is canonical JSON - sorted keys, every number a decimal string - and
its sha256 is the root's `contentHash`. The site serves it at `/sharing/<chainId>/<distributor>/<epoch>.json` and
the `uri` in `RootPublished` is its IPFS address. It holds the window, the rules and exclusions, the income, the
keeper's transactions (512 at most) and price, `W` and the weight floor, and one row per listed account,
`{a, w, s0, s1, cum0, cum1, b}`: its weight, its share of each asset, its cumulative totals - the leaf - and its
balance at the end. Listed are the accounts that take a share and every account that ever took one. An account
weighs only if it held at least a millionth of the supply on average over the window (the floor: `supply / 10^6`
times the window's seconds); below that it takes no share and costs the file no row. The complete balances after
the epoch are not listed: `stateAtEnd` commits to them (their count, sum and sha256 digest), and the next epoch
opens from that state.

Up to 512 rows the file holds them itself. Past that it is an index: the rows are in chunk files
(`curb.sharing.chunk/1`) of 512 consecutive accounts in address order, served at
`/sharing/<chainId>/<distributor>/chunks/<sha256>.json` and on IPFS under the CID their sha256 makes, and the
index names each chunk by its first and last account, its row count, byte length, sha256, tree root and sums. A
chunk is trusted only through the sha256 its index gives, as the index is only through the chain. The tree is cut
the same way: each chunk is a StandardMerkleTree, and the root is the SimpleMerkleTree of the chunk roots, so a
claim proof is the chunk's proof followed by the chunk root's (one chunk: the plain StandardMerkleTree, as before).
The page reads the index and the one chunk that holds the connected account; a verifier reads every chunk.

**The split** (CURB-SHARE v1, exact integer arithmetic): an account's weight is its balance times the seconds it
was held, block by block, from the epoch's first block to its harvest block; excluded accounts weigh nothing. The
epoch's new income, less the keeper's fee - the gas of its transactions, priced by Chainlink, at most 2% - is split
in proportion to weight, rounding down; dust joins the next epoch. The full rules and golden test vectors are in
`services/sharer/spec` in the repository. To recompute a payout from the chain and compare it byte for byte, run
this in `services/sharer` of the repository at `https://github.com/Curb-Dev/curb/tree/f41194461e1e25906da2ce1e0f3fd6ed7fb4dbcb/services/sharer`,
with Node 22.18 or later, after `npm ci --omit=dev`:

```
node src/cli.ts verify --distributor <address> --epoch <n> --rpc <your RPC> --rpc <a second RPC> \
  --config https://<this site>/sharing/8453/config.json --site https://<this site>
```

It prints a verdict line - OK, MISMATCH or UNVERIFIABLE - with every problem it found below it. The exit code is 0
for OK, 1 for a mismatch and 2 when it could not check (UNVERIFIABLE).

### Community posts (EAS)

Every post is an EAS attestation made out to the token (`recipient`), not revocable, with no expiry and no
resolver. A vote's `refUID` is its poll. The site accepts a post only as [Communities](#communities) describes,
reading each from `getAttestation`; `web/community-rules.js` holds the rules the site and the index share.

| Kind | Schema | UID |
|---|---|---|
| Update | `string curbUpdate` | `0x9bf334ce5d868384cea7e04d50e74242c35949fe499f8517cd8054f2f50fc364` |
| Link or note | `string curbField,string curbValue,string curbProof` | `0x19e6166dc5b89bcbccadd630e20821adf8bb5a38c60289da728a6746b18818a1` |
| Poll | `string curbQuestion,string[] curbChoices,uint64 curbEnds` | `0xb9d838680d23091f1b62c4463a09d9de9810e949228ee01b56e5595099740819` |
| Vote | `uint8 curbChoice` | `0xdbc28a7a328db21dee7ac4d99799e52fd67fac3282955b7f68301f6f34bd2d88` |

`curbField` is one of `website`, `x`, `telegram` or `note`; an empty `curbValue` takes the field down.
The site's index of them is `/sharing/8453/communities.json`, with one file per launch at
`/sharing/8453/community/<token>.json`.

### Events

- **CurbLaunchFactory:** `LaunchCreated(launchToken, curve, creator, supply, totalTaxBps)` when a launch is
  created. The registry emits `LaunchRegistered(launchToken, curve, beneficiary)` in the same transaction.
- **Curve:** `CurveBuy(buyer, recipient, quoteIn, tokensOut, fee, tax)` and
  `CurveSell(seller, recipient, tokensIn, quoteOut, fee, tax)`, where `fee` is the platform's share and `tax` the
  creator's. `CurveBuyRefunded(buyer, refund)` for a buy trimmed at the threshold.
  `FeesSwept(protocolAmount, buybackAmount, creatorAmount)` when fees move to the escrow, and
  `FeesRescued(protocolRecipient, creatorRecipient, protocolAmount, creatorAmount)` when the rescue pays them out
  directly. `AutoGraduationFailed(token, gasRemaining)` when the automatic move failed and the launch is Waiting.
- **Graduator:** `Graduated(launchToken, lock, tokenId, sqrtPriceX96, liquidity)` when the pool opens
  and its position is locked, and `RemainderBurned(launchToken, amount)` for the leftover tokens.
  `ReadyNoted(launchToken, at)` when a launch is first noted full and ungraduated, which opens its fee rescue to
  anyone `RESCUE_DELAY()` later.
- **FeeHook:** on every taxed pool swap, `FeePaidDirect(to, token, amount)` or `FeeAccrued(to, token, amount)`
  for each leg that is not zero, paid out or recorded as owed, then
  `FeeCharged(poolId, quoteToken, base, platformAmount, creatorAmount)`. `FeeClaimed(to, token, amount)` when owed
  fees are claimed; on WETH it comes with `PaidAsNative(to, amount)`, or `PaidAsWrapped(to, amount)` when the
  claimant refused ETH. `PlatformFeeBpsAnnounced(previous, next, readyAt)` and
  `PlatformRecipientAnnounced(previous, next, readyAt)` when a policy change is announced, and the matching
  `…Updated` or `…Cancelled` when it is applied or withdrawn.
- **FeeEscrow:** `Credited(recipient, token, amount)` and `Claimed(recipient, token, amount)`. On WETH, `Claimed`
  comes with `ClaimedAsNative(recipient, amount)`, or `ClaimedAsWrapped(recipient, amount)` when the claimant
  refused ETH.
- **PositionLock:** `PositionLocked(tokenId)` when it takes the position at graduation,
  `FeesClaimed(tokenId, to, amount0, amount1)` when LP fees are collected, `FeesHeld(party, currencyIndex,
  amount)` when a transfer of them was refused and they are held, and `FeesReleased(party, amount0, amount1)` when
  held fees are paid.
- **Holder sharing:** the Graduator's `HolderSharingEnabled(launchToken, distributor, factory, by, graduated,
  sinceBlock)`; the hook's `CreatorRedirected(poolId, launchToken, previous, distributor)` and the curve's
  `CreatorFeeRecipientUpdated`. The distributor's `Harvested(received0, received1)`, `RootPublished(epoch,
  merkleRoot, fromBlock, toBlock, dH0, dH1, dK, contentHash, uri, payableAt)`, `RootVetoed(epoch, reason)`,
  `RootActivated(epoch, root)`, `Paid(account, to, amount0, amount1, pushed)`, `PushSkipped(account, asset)`,
  `ExcludedLeaf(account)` and `KeeperPaid(payee, amount)`. The factory's `PublisherAnnounced`,
  `PublisherUpdated`, `PublisherRevoked`, `KeeperPayeeAnnounced`, `KeeperPayeeUpdated`, `VetoerSet`,
  `VetoerRemovalAnnounced`, `Frozen`, `UnfreezeAnnounced`, `UnfreezeCancelled` (a freeze that cancelled an
  announced unfreeze), `Unfrozen` and `PendingCancelled`; the catalog's `FactoryAdmitted`, `FactoryProposed`,
  `FactoryCancelled`, `FactoryRetired` and `RecommendedSet`.

### Fee routes

**On the curve**, the platform's share and the creator's share of each trade stay inside the curve. The creator
moves them to the escrow with `sweepFees(0)`, and graduation sweeps them automatically. In the escrow, which is
one per paired asset, each owner claims its own balance with `claimToken(asset)`. The rescue above is the only
other way out, and it pays both owners directly.

**In the pool**, the hook charges the tax on the paired-asset side: on a buy, on the whole input, before the swap;
on a sell, on the gross output, after it. Each leg is rounded down on its own: `base × bps ÷ 10,000`. On every
pair except WETH both legs are paid out in the swap, and a leg whose transfer is refused (for example by an
issuer) is recorded as owed instead of stopping the trade. On a WETH pool both legs are always recorded as owed.
Owners take what is owed with `FeeHook.claim(asset)`.

**WETH claims** from the escrow and the hook are paid as ETH. An address that refuses ETH gets WETH instead.

**The LP fee** stays in the locked position until `PositionLock.claimFees()` collects it for `feeRecipient()` -
the beneficiary, or the launch's distributor once it shares its fees - in both of the pool's tokens. On a WETH pool
that side arrives as WETH.

**With holder sharing on**, the curve's creator tax, the pool's creator leg and the LP fees all go to the launch's
distributor; the platform's share is unchanged.

**Buyback** is off: every launch records `buybackBurnBps` as 0, so no part of any fee goes to a buyback vault.
What the platform does with the fees it receives is a treasury decision, not contract code.

---

## Contracts and security

### CURB contracts

CURB is deployed on Base mainnet (chain id 8453), since 16 October 2026. These are its contracts; no other
contract is CURB's, whatever it claims.

| Contract | Address on Base |
|---|---|
| LaunchRegistry | `0x86e9a01F3959A96469051AE1a73D5C09b0BaC110` |
| Graduator | `0xA9865e07Ce4EC0cCf7A521B98640031285C92712` |
| FeeHook | `0xF85Ce05c2Ba8533d79f009fd3A3c8517aaBda0cC` |
| LaunchLens | `0xE6F85A3e97dD2F1a58acBA7A68a663E1f66C52c8` |
| SharingCatalog | `0xD337d59a1e300bf88F5566395C71Df7d5651c5eF` |
| HolderDistributorFactory | `0x3EBCCB246BA77D21a8a1f084CAF590c74FbC63b8` |
| CurbRouter | `0xEa20C3266229a01cd0f45D9c7921a45d5b359561` (see [CURB router](#curb-router)) |

Each paired asset's factory is listed by the registry (`launcherCount()`, `launcherAt(i)`). Each factory names
its own `quoteToken()`, `feeEscrow()`, `feePolicy()` and `buybackVault()`.

### Paired-asset addresses

These tokens are issued by others, not by CURB.

| Asset | Address on Base |
|---|---|
| WETH | `0x4200000000000000000000000000000000000006` |
| USDC | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| cbBTC | `0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf` |
| VIRTUAL | `0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b` |
| AERO (the old token, not offered for new launches) | `0x940181a94A35A4569E4529A3CDfB74e38FD98631` |
| cbXRP | `0xcb585250f852C6c6bf90434AB21A00f02833a4af` |
| cbZEC | `0xB2000000000000000000008501b13360000cb2EC` |
| NVDAc | `0xb20000000000000000000078ee7ce2fE4908108C` |
| GOOGLc | `0xb2000000000000000000002D0BA3164cc74f58B7` |
| SPCXc | `0xb2000000000000000000007b9fcbd005511aCBd5` |
| AMZNc | `0xb200000000000000000000d9192b6B456483C2E8` |
| MSFTc | `0xB200000000000000000000Ab99cFa739E253872B` |
| AAPLc | `0xb200000000000000000000C2e324d24d7eEcd1fb` |
| METAc | `0xb2000000000000000000008bC8786B856E61707C` |
| MSTRc | `0xb2000000000000000000004884b426556b92883d` |
| SNDKc | `0xb200000000000000000000397293Cb8cda9a10c5` |
| TSLAc | `0xb2000000000000000000001e800a7f5189430cD0` |

### Other contracts the site sends to

These are not CURB's. The site sends trades to them where a route needs them.

| Contract | Address on Base | Used for |
|---|---|---|
| Aerodrome SwapRouter | `0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F` | The [Aerodrome route](#aerodrome-route) and selling back |
| Uniswap UniversalRouter | `0x6ff5693b99212da76ad316178a184ab56d299b43` | Pool trades paid in ETH, and ETH buys where the CURB router cannot be used |

Every transaction the site sends ends with CURB's Base Builder Code: 29 bytes after the calldata (ERC-8021), the
code `bc_hhvip0hj`, its length, schema 0 and the ERC's marker. The contract called reads its arguments and never
the bytes after them, so the call does the same; Base reads them to count the activity the site brings. A transfer
with no calldata is sent as it is.

### Aerodrome route

Paying ETH for a curve buy on the ten tokenized stocks, cbXRP or cbZEC can take a second route: the ETH is
swapped into the paired asset on Aerodrome Slipstream (its "Gauges V3" deployment, where those assets' deepest
pools are), and the curve is then bought with exactly what arrived. It is for curve buys only: a sale for ETH and
a pool trade after graduation swap through Uniswap v3. Nothing of CURB's is involved; the site pins Aerodrome's
contracts the way it pins the CURB router:

| Contract | Address on Base | Runtime code hash |
|---|---|---|
| SwapRouter | `0x698Cb2b6dd822994581fEa6eA4Fc755d1363A92F` | `0xfedc4e21e1097b0ec1b4f1aa901cf645c22f9e5d297727b0f37275ee1d083df4` |
| Quoter | `0x514c8B5f54112481E28028F1166Bd78501089259` | `0x4c4c43e0024343e65597f0f0a1b829aaf69e5a6c0a0148fb63d28ff5730be551` |
| CL PoolFactory | `0xf8f2eB4940CFE7d13603DDDD87f123820Fc061Ef` | (fixed by the router's code) |

- The site sends nothing to the router and takes no quote from the quoter unless `eth_getCode` at each address
  hashes to its value, asked again right before every transaction to the router. The router's code embeds the
  factory and WETH, and the factory cannot be upgraded: its code has no function that changes its pool
  implementation and no upgrade function, and it is not a proxy. Aerodrome can still change pool fees; every
  swap is bounded by its minimum.
- A buy sends the router only ETH, as the transaction's value; it approves nothing. Selling back gives the router
  an approval for exactly the amount sold, and the router pulls only from you, inside your own swap. Only fixed
  paths are used, each from WETH to the asset, and the swap always pays you.
- **When it is used.** With the CURB router usable, only when Aerodrome delivers at least 0.5% more of the asset
  than the CURB router's route and the difference is worth at least 0.0005 ETH, or when Uniswap cannot fill the
  amount. Without the CURB router, whenever Aerodrome is usable and delivers at least what the other two-step route
  would. Decided on every quote; the press quotes again, and if it would take another route than the one shown
  that needs more confirmations or has a lower minimum, it sends nothing and asks you to press again. Whatever the
  route, a buy is never sent with a lower minimum than the quote showed: if the price moved past your slippage
  since, it is refused rather than sent lower.
- **The issuer, before the first step.** The route is offered only when the issuer has positively allowed you to
  send and receive the asset, the curve to receive and pull it, and Aerodrome's router to pull it (for a sale
  back), or, for cbXRP, has not blacklisted the router.
- **Up to 3 confirmations:** the swap, an approval for exactly what it delivered, and the buy. The buy never
  accepts a worse price than the quote showed, and is simulated before your wallet is asked. ETH is kept back
  for the gas of the later steps.
- **When the buy does not happen** - you decline it, the price moved, the curve filled, or it refunds part past
  the threshold - you keep what the swap delivered. The launch's page remembers it across reloads and offers
  **Buy with it** (pay with the asset, at most two confirmations) and **Sell it back** (back to ETH on
  Aerodrome). While you hold it, a new ETH buy of that launch is refused, so a second swap is not bought by
  mistake.
- A pool that keeps liquidity at extreme prices can take any amount and pay almost nothing for the excess; the
  Chainlink check is what stops that: it warns at 5% and 15% below the market and sends nothing past 50%.

### Audits and security contact

The contracts were reviewed in house, with a final internal audit before the mainnet deployment. Its report
will be linked here. Like any contracts, they can still have bugs.

<!-- PLACEHOLDER (owner): the link to the final internal audit's report. -->

To report a vulnerability, write to **security@curbfun.xyz**. Please do not disclose it publicly until it is
fixed.

---

## Phone wallets (WalletConnect)

**Connect wallet** lists the browser wallets made for Ethereum's chains that work on Base - MetaMask, Rabby Wallet,
Coinbase Wallet, Trust Wallet, OKX Wallet, Rainbow, Zerion and Brave Wallet - when your browser has them. A wallet
made for another chain first (Phantom, Keplr, TronLink and the like) is not listed; a wallet on your phone can still
connect as a phone wallet if it supports WalletConnect. If two wallets in your browser both say they are the same
one, both are listed, the site says so, and neither is chosen for you. The one you pick is the only one the site
asks from then on, and it is remembered for your next visit until you press Disconnect. If it does not connect - you decline, or it is
locked - while another wallet is there to pick, it is forgotten, and the next Connect asks which wallet again.

CURB works inside **Coinbase Wallet's in-app browser** (the app called the Base App until September 2026): open
[go.base.app/app?url=https%3A%2F%2Fcurbfun.xyz%2F](https://go.base.app/app?url=https%3A%2F%2Fcurbfun.xyz%2F) on your
phone, and the site opens inside the app with its wallet already connected. There the app's own wallet is the one
the site asks, as Coinbase Wallet, and no phone wallet is offered. Its accounts are smart wallets: what you confirm
is carried on chain inside a transaction of its own, which can succeed while your operation inside it reverts. The
site reads the operation's own result, so an operation that reverted is reported as failed - nothing is called
bought, sold or claimed.

Where the site offers it, **Phone wallet** connects a wallet on your phone through WalletConnect: scan the code with
the wallet, or, on the phone itself, open the wallet from the list.

- **What Reown's relay sees.** WalletConnect carries the messages between this site and your wallet through Reown's
  relay (relay.walletconnect.org). For each transaction it sees the method, the chain, the contract the transaction
  goes to and the transaction's hash, as well as your IP address and this site's project id. To vouch for this site
  to your wallet, Reown's Verify service loads a hidden frame from verify.walletconnect.org. The code's own usage
  reports are switched off.
- **What the site asks.** Only to send transactions on Base, from the account you connected. It never asks the
  wallet to sign a message, and everything it reads comes from its own endpoint, not through the relay.
- **One tab at a time.** WalletConnect runs in one tab of this site at a time. Another tab says so and waits.
- **Five minutes to confirm.** A request your wallet answers later than that is lost, and the site cannot tell
  whether the transaction went out: check your wallet's activity before you send again.
- **The code is Reown's**, served from this site unchanged and loaded only when you pick Phone wallet, under the
  WalletConnect Community License Agreement (linked from the [terms](/terms)). Portions © 2025 Reown, Inc. All
  Rights Reserved.

---

## For AI agents

AI assistants can read CURB's public data and give people a link to the launch form. They never build or
send transactions. Start with [llms.txt](https://curbfun.xyz/llms.txt) and the
[agent guide](https://curbfun.xyz/agents/curb.md). The data:
[deployment.json](https://curbfun.xyz/agents/deployment.json) (contracts, paired assets, graduation thresholds)
and [launches.json](https://curbfun.xyz/sharing/8453/launches.json) (every launch, written when something
changed and at least every 6 hours).

**Ask your AI.** Under **Describe your launch** on the form, **Ask your AI** gives a prompt to paste into the assistant
you use. It sends the assistant to the agent guide and asks it for a launch link, and tells it never to ask for a seed
phrase, a key or a wallet address and never to suggest a dev buy. The link it gives fills only what any link may; you
check every field and sign yourself.

---

## SDK and embeds

Other sites can show a launch, offer a launch button, or read CURB's launches with a small script. All three are
read only: none of them can ask a wallet for anything or send a transaction.

### Embeds

A launch's card - its symbol, name, where its curve stands and its paired asset - as one link to its page on CURB:

```html
<iframe src="https://curbfun.xyz/embed/card?token=0x…" title="A launch on Curb" width="360" height="200"
        style="border:0;max-width:100%" loading="lazy"></iframe>
```

A **Launch your community token** button, "Powered by Curb". It opens the create form in a new tab, filled with
what its address carries, by the same rules as any launch link: the paired asset, name, symbol, tax and who earns
it, never a wallet or a dev buy.

```html
<iframe src="https://curbfun.xyz/embed/launch-button?factory=0x…&name=Moon%20Cat&symbol=MCAT&tax=2&earn=holders"
        title="Launch your community token" width="280" height="60" style="border:0" loading="lazy"></iframe>
```

Add `&theme=light` or `&theme=dark` to either; without it they follow the visitor's setting. The card shows the
launch's status, its price and market cap in its paired asset, and its progress to graduation, read through CURB's
own endpoint whatever its address says. These two are the only pages of the site another site may frame. They have
their own policy - this site's script files only, no forms - and load no wallet code.

### SDK

`curb-sdk.js` is one file with no dependencies, for a web page or Node 18 and later. It reads launches through any
Base endpoint you give it and builds links to CURB. It asks the endpoint for `eth_chainId`, `eth_blockNumber` and
`eth_call` only, and has no code that signs or sends. SDK version 1.0.0:

```html
<script src="https://curbfun.xyz/curb-sdk.js"
        integrity="sha256-a60855ioa7RzHbmAL26nfR8Mxps7q1X78txhk0WNSfY=" crossorigin="anonymous"></script>
```

The `integrity` value is the file's SHA-256, so a browser refuses any other file at that address. When a new
version is published, this page gives its new hash.

```js
const curb = CurbSDK.connect({ rpc: "https://your-base-endpoint" });
const { total, launches } = await curb.launches({ start: 0, count: 20 }); // oldest first, up to 50 a page
const one = await curb.launch("0x…");      // its record, name, symbol and page address; null if none
const asset = await curb.tokenInfo(one.quoteToken);
const m = await curb.market(one.token);   // price and market cap, in the paired asset
const link = curb.launchLink({ factory: "0x…", name: "Moon Cat", symbol: "MCAT", tax: "2", earn: "you" });
```

| Call | Gives |
|---|---|
| `launchCount()` | how many launches the registry holds |
| `launches({ start, count })` | `{ total, launches }`, each launch's record as the lens reads it |
| `launch(token)` | one record, with `name`, `symbol`, `tokenURI` and `url`; `null` when it is no launch |
| `market(token)` | `{ price, marketCap, quote, source }` in the paired asset's whole units: the curve's price while it sells, its Uniswap v4 pool's once graduated (`source` `curve` or `pool`); `null` figures and `source` `unpriced` where the chain gives no price |
| `tokenInfo(token)` | any token's `name`, `symbol` and `decimals` |
| `balanceOf(token, holder)` | a balance, as a BigInt |
| `stats()`, `launchesFile()`, `history(token)`, `communities()` | the site's data files, as JSON |
| `tokenUrl(token)`, `launchLink(v)` | the launch's page; a prefilled launch link (`{ url, written, left }`) |
| `shareLinks(token, text)` | the launch's page with a ready post for X and Telegram (`{ url, x, telegram }`) |
| `embedCard(token)`, `embedButton(v)` | the embeds above, as HTML |

A record holds `status` and `statusName` (`selling`, `waiting`, `graduated`), `curve`, `quoteToken`,
`creator`, the reserves, `raised`, `graduationThreshold`, `progressBps`, `pool`, `launchedAt` and
`holderDistributor`. Amounts are BigInt in the smallest unit. The name, symbol and `tokenURI` are the creator's own
text: show them as text. An endpoint for another chain is refused before anything is read. [The example page](/sdk)
lists the newest launches with it.
