/* ═══════════════════════════════════════════════════════════════════════════
   AskOne artboards — the two Phase 1 screens, composed only from kit.css.
   No styling lives here: if a screen needs something the kit cannot express,
   the fix is a new modifier in kit.css, not a style attribute in this file.

   The content is fixture data. There is no storage, no persistence and no
   network — 004 puts the real model behind these same shapes.
   ═══════════════════════════════════════════════════════════════════════════ */

window.AskOne = (function () {
  "use strict";

  /* ── icons ────────────────────────────────────────────────────────────────
     lucide, inlined so an artboard opens from the filesystem with no build.
     The app uses lucide-react (pinned) with these same names.              */
  var PATHS = {
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    "arrow-up": '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
    pin: '<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>',
    monitor: '<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
    "chevron-right": '<path d="m9 18 6-6-6-6"/>',
    square: '<rect width="16" height="16" x="4" y="4" rx="2"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>'
  };

  function icon(name, size) {
    return '<svg class="icon" style="--icon:' + (size || 16) + 'px" viewBox="0 0 24 24" fill="none" ' +
      'stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" ' +
      'aria-hidden="true">' + PATHS[name] + "</svg>";
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  /* ── fixtures ──────────────────────────────────────────────────────────── */

  var LIVE = {
    name: "Cohort 12 — Week 3 Q&A",
    host: "Pawel Huryn",
    code: "K7QM2P",
    here: 84,
    cap: 1000,
    questions: 31,
    waiting: 3,
    open: "12:04"
  };

  var CLOSED = [
    { name: "AMA — Pricing for solo educators", code: "T9DC3F", questions: 47, joined: 212, closed: "Aug 21", purge: "deleted in 24 days" },
    { name: "Office hours — 19 August", code: "B6WN4J", questions: 12, joined: 38, closed: "Aug 19", purge: "deleted in 22 days" },
    { name: "Workshop — Writing a PRD in public", code: "X3PT7L", questions: 54, joined: 96, closed: "Aug 8", purge: "deleted in 11 days" }
  ];

  var QUESTIONS = [
    { id: 1, text: "How do you keep a roadmap useful when leadership re-prioritises it every month?", votes: 47, pinned: true, by: "Marta" },
    { id: 2, text: "What's the smallest useful PRD you've ever shipped?", votes: 31 },
    { id: 3, text: "Do you still write user stories, or has that quietly gone away?", votes: 24, by: "Kenji" },
    { id: 4, text: "How do you say no to a customer without losing the account?", votes: 19 },
    { id: 5, text: "Is there a point where a solo PM should stop running discovery calls themselves?", votes: 12 },
    { id: 6, text: "What do you use for the roadmap itself — a tool, or just a doc?", votes: 9, answered: true },
    { id: 7, text: "Can you share the template from slide 14?", votes: 5, by: "Ana" }
  ];

  var ROOM_COLS = "minmax(0,1fr) 110px 96px 92px 132px 18px";

  /* ── screen 1 · host, rooms list ───────────────────────────────────────── */

  function rooms(st) {
    var open = st.mode !== "empty";

    var bar =
      '<header class="bar">' +
        '<div class="bar__mark"><span class="lamp' + (open ? " lamp--live" : "") + '"></span><a class="bar__home" href="host-rooms.html">AskOne</a></div>' +
        '<div class="cluster" style="--gap:var(--s-6)">' +
          '<span class="bar__meta">Workspace <b>Product Compass</b></span>' +
          '<span class="bar__tag">Pro</span>' +
          '<span class="bar__avatar">PH</span>' +
        "</div>" +
      "</header>";

    var head =
      '<div class="page__head">' +
        '<h1 class="page__title">Rooms</h1>' +
        '<button class="btn btn--primary">' + icon("plus") + " Open a room</button>" +
      "</div>";

    if (!open) {
      return '<div class="screen">' + bar +
        '<main class="page">' + head +
          '<section class="panel">' +
            '<div class="panel__head"><span class="lamp"></span><span class="label">No room open</span></div>' +
            '<div class="empty">' +
              '<div class="marquee marquee--unlit empty__ghost"><div class="marquee__cells">' +
                "------".split("").map(function () { return '<span class="marquee__cell">–</span>'; }).join("") +
              "</div></div>" +
              '<h2 class="empty__title">Open a room and the code lights up here.</h2>' +
              '<p class="empty__body">Your audience joins at one.com/r/ plus the code — from a phone, with no account and nothing to install. You keep the queue; they keep the votes.</p>' +
              '<button class="btn btn--primary btn--tap">' + icon("plus") + " Open a room</button>" +
              '<p class="empty__fine">Free plan · one room at a time · up to 100 people</p>' +
            "</div>" +
          "</section>" +
        "</main></div>";
    }

    var cells = LIVE.code.split("").map(function (c) {
      return '<span class="marquee__cell">' + c + "</span>";
    }).join("");

    var console_ =
      '<section class="panel">' +
        '<div class="panel__head panel__head--lit">' +
          '<span class="onair"><span class="lamp lamp--live"></span>On air</span>' +
          '<h2 class="panel__title">' + esc(LIVE.name) + "</h2>" +
          '<span class="cluster push">' +
            '<button class="btn btn--ghost btn--sm">' + icon("monitor", 15) + " Open projector</button>" +
            '<button class="btn btn--ghost btn--sm">' + icon("square", 15) + " Close room</button>" +
          "</span>" +
        "</div>" +
        '<div class="panel__split">' +
          '<div class="panel__pane marquee">' +
            '<span class="label">Join code</span>' +
            '<div class="marquee__cells">' + cells + "</div>" +
            '<div class="marquee__foot">one.com/r/' + LIVE.code +
              ' <button class="mono-action" data-act="copy"><span data-copy>Copy link</span></button></div>' +
          "</div>" +
          '<div class="panel__rule"></div>' +
          '<div class="panel__pane meters">' +
            '<div class="meter"><span class="label">Here now</span><b class="meter__value">' + LIVE.here + "</b>" +
              '<div class="meter__track"><i class="meter__fill" style="width:' + (LIVE.here / LIVE.cap * 100).toFixed(1) + '%"></i></div>' +
              '<span class="label">of 1,000</span></div>' +
            '<div class="meter"><span class="label">Questions</span><b class="meter__value">' + LIVE.questions + "</b></div>" +
            '<div class="meter meter--alert"><span class="label">Waiting</span><b class="meter__value">' + LIVE.waiting + "</b></div>" +
            '<div class="meter"><span class="label">Open for</span><b class="meter__value">' + LIVE.open + "</b></div>" +
          "</div>" +
        "</div>" +
      "</section>";

    var table =
      '<section class="panel">' +
        '<div class="table" style="--cols:' + ROOM_COLS + '">' +
          '<div class="table__head">' +
            '<span class="label">Closed rooms</span><span class="label">Code</span>' +
            '<span class="label">Questions</span><span class="label">Joined</span>' +
            '<span class="label">Closed</span><span></span>' +
          "</div>" +
          CLOSED.map(function (r) {
            return '<button class="table__row">' +
              '<span class="table__name">' + esc(r.name) + "</span>" +
              '<span class="table__code">' + r.code + "</span>" +
              '<span class="table__num">' + r.questions + "</span>" +
              '<span class="table__num">' + r.joined + "</span>" +
              '<span class="table__meta">' + r.closed + " · " + r.purge + "</span>" +
              '<span class="table__chev">' + icon("chevron-right", 15) + "</span>" +
            "</button>";
          }).join("") +
        "</div>" +
      "</section>";

    return '<div class="screen">' + bar +
      '<main class="page">' + head + console_ + table +
        '<p class="page__foot">' + icon("trash", 13) + " Purged 30 days after close</p>" +
      "</main></div>";
  }

  /* ── screen 2 · participant, room page ─────────────────────────────────── */

  function votesOf(st, q) { return q.votes + (st.voted[q.id] ? 1 : 0); }

  function queue(st) {
    var list = QUESTIONS.slice();
    if (st.tab === "recent") {
      list.reverse();
    } else {
      list.sort(function (a, b) {
        if (!!a.answered !== !!b.answered) return a.answered ? 1 : -1;
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return votesOf(st, b) - votesOf(st, a);
      });
    }
    return st.mine.concat(list);
  }

  function field(st) {
    return '<div class="field">' +
      '<div class="field__row">' +
        '<textarea class="field__input" data-act="draft" maxlength="300" placeholder="Ask a question" aria-label="Ask a question">' + esc(st.draft) + "</textarea>" +
        '<button class="field__send" data-act="send">Ask</button>' +
      "</div>" +
      '<div class="field__meta">' +
        '<span>Asking as <button class="field__you" data-act="name">Guest · add a name</button></span>' +
        "<span data-count>" + st.draft.length + "/300</span>" +
      "</div>" +
    "</div>";
  }

  function room(st) {
    var open = st.mode !== "empty";

    var head =
      '<header class="roomhead">' +
        '<div class="cluster"><span class="lamp lamp--live"></span>' +
          '<div class="roomhead__name">' + esc(LIVE.name) + "</div></div>" +
        '<div class="strip">' +
          '<span class="strip__stat">Here <b>' + (open ? LIVE.here : 12) + "</b></span>" +
          '<span class="strip__stat">Questions <b>' + (open ? LIVE.questions : 0) + "</b></span>" +
          '<span class="strip__stat">Open <b>' + (open ? LIVE.open : "00:41") + "</b></span>" +
        "</div>" +
      "</header>";

    if (!open) {
      return '<div class="screen">' + head +
        '<div class="feed"><div class="empty empty--center">' +
          '<h2 class="empty__title empty__title--sm">The queue is empty.</h2>' +
          '<p class="empty__body empty__body--sm">Ask the first question. The room votes, the list re-ranks, and the top one is what ' + LIVE.host.split(" ")[0] + " takes next.</p>" +
        "</div></div>" +
        field(st) + "</div>";
    }

    var rank = 0;
    var feed = queue(st).map(function (q) {
      var mine = !!q.mine;
      var count = mine ? 0 : votesOf(st, q);
      var on = !mine && !!st.voted[q.id];

      var gutter;
      if (mine) gutter = '<span class="qrow__rank">··</span>';
      else if (q.answered) gutter = '<span class="qrow__rank">' + icon("check", 13) + "</span>";
      else { rank++; gutter = '<span class="qrow__rank">' + (rank < 10 ? "0" + rank : rank) + "</span>"; }

      var chips = "";
      if (q.pinned) chips += '<span class="chip chip--live">' + icon("pin", 10) + " Up next</span>";
      if (q.answered) chips += '<span class="chip chip--answered">Answered</span>';
      if (mine) chips += '<span class="chip chip--live">Waiting for the host</span><span class="qrow__by">only you can see it</span>';
      if (q.by) chips += '<span class="qrow__by">' + esc(q.by) + "</span>";

      var mods = (q.pinned ? " qrow--pinned" : "") + (q.answered ? " qrow--answered" : "") + (mine ? " qrow--pending" : "");

      return '<article class="qrow' + mods + '">' + gutter +
        "<div>" +
          '<p class="qrow__text">' + esc(q.text) + "</p>" +
          (chips ? '<div class="qrow__meta">' + chips + "</div>" : "") +
        "</div>" +
        '<button class="vote' + (on ? " is-on" : "") + '" data-act="vote" data-id="' + q.id + '"' +
          (mine ? " disabled" : "") + ' aria-pressed="' + on + '" aria-label="Upvote this question">' +
          icon("arrow-up", 14) + "<b>" + count + "</b>" +
        "</button>" +
      "</article>";
    }).join("");

    return '<div class="screen">' + head +
      '<div class="tabs" role="tablist">' +
        '<button class="tab" role="tab" data-act="tab" data-tab="top" aria-selected="' + (st.tab === "top") + '">Top</button>' +
        '<button class="tab" role="tab" data-act="tab" data-tab="recent" aria-selected="' + (st.tab === "recent") + '">Recent</button>' +
      "</div>" +
      '<div class="feed">' + feed + "</div>" +
      field(st) + "</div>";
  }

  /* ── mount ─────────────────────────────────────────────────────────────────
     Renders a screen into an element and wires the interactions an artboard
     needs to be worth clicking: vote, re-rank, ask, switch tab, copy.      */

  var SCREENS = { rooms: rooms, room: room };
  var nextId = 100;

  function mount(el, which, init) {
    var st = { mode: "full", tab: "top", voted: { 3: true }, mine: [], draft: "" };
    for (var k in (init || {})) st[k] = init[k];

    function paint(focus) {
      el.innerHTML = SCREENS[which](st);
      if (typeof el.onpaint === "function") el.onpaint();
      if (focus) {
        var t = el.querySelector('[data-act="draft"]');
        if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); }
      }
    }

    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-act]");
      if (!b) return;
      var act = b.dataset.act;

      if (act === "vote") {
        if (st.voted[b.dataset.id]) delete st.voted[b.dataset.id];
        else st.voted[b.dataset.id] = true;
        paint();
      } else if (act === "tab") {
        st.tab = b.dataset.tab;
        paint();
      } else if (act === "send") {
        var ta = el.querySelector('[data-act="draft"]');
        var text = ((ta && ta.value) || "").trim();
        if (!text) { if (ta) ta.focus(); return; }
        st.mine.unshift({ id: nextId++, text: text, votes: 0, mine: true });
        st.draft = "";
        st.tab = "top";
        paint();
      } else if (act === "copy") {
        var l = b.querySelector("[data-copy]");
        if (l && l.textContent === "Copy link") {
          l.textContent = "Copied";
          setTimeout(function () { l.textContent = "Copy link"; }, 1500);
        }
      }
    });

    el.addEventListener("input", function (e) {
      var ta = e.target.closest('[data-act="draft"]');
      if (!ta) return;
      st.draft = ta.value;
      var c = el.querySelector("[data-count]");
      if (c) c.textContent = ta.value.length + "/300";
    });

    el.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" || e.shiftKey) return;
      if (!e.target.closest('[data-act="draft"]')) return;
      e.preventDefault();
      var send = el.querySelector('[data-act="send"]');
      if (send) send.click();
    });

    paint();

    return {
      state: st,
      paint: paint,
      setMode: function (m) { st.mode = m; paint(); }
    };
  }

  return { mount: mount, rooms: rooms, room: room, icon: icon, fixtures: { LIVE: LIVE, CLOSED: CLOSED, QUESTIONS: QUESTIONS } };
})();
