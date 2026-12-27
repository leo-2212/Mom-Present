/* Mom-Present frontend logic: countdown, ambience, guestbook API, gifts API. */
(function () {
  'use strict';

  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* ---------- Stars ---------- */
  var sky = document.getElementById('sky');
  for (var i = 0; i < 70; i++) {
    var star = document.createElement('div');
    star.className = 'star';
    var size = 1 + Math.random() * 2;
    star.style.width = size + 'px';
    star.style.height = size + 'px';
    star.style.left = Math.random() * 100 + '%';
    star.style.top = Math.random() * 70 + '%';
    star.style.animationDelay = (Math.random() * 3).toFixed(2) + 's';
    sky.appendChild(star);
  }

  /* ---------- Floating hearts ---------- */
  var HEART_SVG =
    "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 29'>" +
    "<path d='M16 8C16 5 13 2 9.5 2 5 2 2 5.5 2 9.5 2 16 9 21.5 16 27 23 21.5 30 16 30 9.5 30 5.5 27 2 22.5 2 19 2 16 5 16 8Z' fill='#f2c76e'/></svg>";

  if (!reducedMotion) {
    for (var h = 0; h < 10; h++) {
      var heart = document.createElement('div');
      heart.className = 'float-heart';
      heart.style.left = Math.random() * 100 + '%';
      heart.style.animationDuration = (14 + Math.random() * 12).toFixed(1) + 's';
      heart.style.animationDelay = (Math.random() * 14).toFixed(1) + 's';
      heart.innerHTML = HEART_SVG;
      sky.appendChild(heart);
    }
  }

  /* ---------- Fireworks ---------- */
  var canvas = document.getElementById('fireworks');
  var ctx = canvas.getContext('2d');
  var W = 0;
  var H = 0;
  var particles = [];

  function resize() {
    W = canvas.width = window.innerWidth;
    H = canvas.height = window.innerHeight;
  }
  resize();
  window.addEventListener('resize', resize);

  function burst(x, y) {
    var hue = Math.floor(Math.random() * 360);
    for (var i = 0; i < 46; i++) {
      var a = Math.random() * Math.PI * 2;
      var s = 1 + Math.random() * 3.4;
      particles.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 1, hue: hue });
    }
  }

  function tick() {
    ctx.clearRect(0, 0, W, H);
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.02;
      p.vx *= 0.985;
      p.vy *= 0.985;
      p.life -= 0.012;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.globalAlpha = Math.max(p.life, 0);
      ctx.fillStyle = 'hsl(' + p.hue + ' 90% 66%)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    window.requestAnimationFrame(tick);
  }

  if (!reducedMotion) {
    window.requestAnimationFrame(tick);
    setInterval(function () {
      burst(W * (0.15 + Math.random() * 0.7), H * (0.12 + Math.random() * 0.35));
    }, 2600);
    window.addEventListener('pointerdown', function (e) {
      if (e.target.closest('a, button, input, textarea, select, label, .gift')) return;
      burst(e.clientX, e.clientY);
    });
  }

  /* ---------- Countdown to 1 Jan 2027 (visitor's local time) ---------- */
  var target = new Date('2027-01-01T00:00:00');
  var elD = document.getElementById('cd-days');
  var elH = document.getElementById('cd-hours');
  var elM = document.getElementById('cd-mins');
  var elS = document.getElementById('cd-secs');
  var cdLabel = document.getElementById('cd-label');

  function pad(n) { return n < 10 ? '0' + n : String(n); }

  function updateCountdown() {
    var diff = target.getTime() - Date.now();
    if (diff <= 0) {
      elD.textContent = '0'; elH.textContent = '0'; elM.textContent = '0'; elS.textContent = '0';
      cdLabel.textContent = 'It is 2027 - Happy New Year, Mom!';
      return;
    }
    var secs = Math.floor(diff / 1000);
    elD.textContent = Math.floor(secs / 86400);
    elH.textContent = pad(Math.floor((secs % 86400) / 3600));
    elM.textContent = pad(Math.floor((secs % 3600) / 60));
    elS.textContent = pad(secs % 60);
  }
  updateCountdown();
  setInterval(updateCountdown, 1000);

  /* ---------- API helpers ---------- */
  function api(path, options) {
    return fetch(path, options).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error(data && data.error ? data.error : 'Request failed (' + res.status + ')');
        }
        return data;
      });
    });
  }

  function formatDate(iso) {
    try {
      return new Intl.DateTimeFormat(undefined, {
        month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
      }).format(new Date(iso));
    } catch (e) {
      return '';
    }
  }

  function rememberName(name) {
    if (name) {
      try { localStorage.setItem('mom-present-name', name); } catch (e) { /* private mode */ }
    }
  }

  function savedName() {
    try { return localStorage.getItem('mom-present-name') || ''; } catch (e) { return ''; }
  }

  /* ---------- Wishes wall ---------- */
  var wishForm = document.getElementById('wish-form');
  var wishName = document.getElementById('wish-name');
  var wishMessage = document.getElementById('wish-message');
  var wishNote = document.getElementById('wish-note');
  var wishList = document.getElementById('wish-list');
  var wishBtn = wishForm.querySelector('button');

  wishName.value = savedName();

  function renderWishes(messages) {
    wishList.textContent = '';
    if (!messages.length) {
      var p0 = document.createElement('p');
      p0.className = 'muted';
      p0.textContent = 'No wishes yet - be the first to write one.';
      wishList.appendChild(p0);
      return;
    }
    messages.forEach(function (m) {
      wishList.appendChild(buildWishCard(m));
    });
  }

  function buildWishCard(m) {
    var card = document.createElement('div');
    card.className = 'wish';
    var who = document.createElement('p');
    who.className = 'who';
    who.textContent = m.name;           // textContent -> no HTML injection
    var what = document.createElement('p');
    what.className = 'what';
    what.textContent = m.message;
    var when = document.createElement('p');
    when.className = 'when';
    when.textContent = formatDate(m.createdAt);
    card.appendChild(who);
    card.appendChild(what);
    card.appendChild(when);
    return card;
  }

  function loadWishes() {
    api('/api/messages').then(function (data) {
      renderWishes(data.messages || []);
    }).catch(function () {
      wishList.textContent = '';
      var p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Could not load wishes right now.';
      wishList.appendChild(p);
    });
  }

  wishForm.addEventListener('submit', function (e) {
    e.preventDefault();
    var name = wishName.value.trim();
    var message = wishMessage.value.trim();
    if (!message) {
      wishNote.textContent = 'Please write a short wish first.';
      wishNote.className = 'form-note error';
      return;
    }
    rememberName(name);
    wishBtn.disabled = true;
    wishNote.textContent = '';
    wishNote.className = 'form-note';
    api('/api/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name, message: message })
    }).then(function (data) {
      wishMessage.value = '';
      wishNote.textContent = 'Your wish is on the wall. Thank you!';
      wishNote.className = 'form-note ok';
      if (data && data.message && wishList.firstChild) {
        wishList.insertBefore(buildWishCard(data.message), wishList.firstChild);
      } else {
        loadWishes();
      }
    }).catch(function (err) {
      wishNote.textContent = err.message || 'Could not save the wish.';
      wishNote.className = 'form-note error';
    }).finally(function () {
      wishBtn.disabled = false;
    });
  });

  /* ---------- Gift list ---------- */
  var giftList = document.getElementById('gift-list');

  function renderGifts(gifts) {
    giftList.textContent = '';
    gifts.forEach(function (g) {
      var card = document.createElement('div');
      card.className = 'gift' + (g.reserved ? ' reserved' : '');
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      var title = document.createElement('h3');
      title.textContent = g.title;
      var note = document.createElement('p');
      note.textContent = g.reserved && g.reservedBy
        ? 'Reserved by ' + g.reservedBy + ' - tap again to release.'
        : g.note + ' - tap to reserve.';
      card.appendChild(title);
      card.appendChild(note);
      if (g.reserved) {
        var tag = document.createElement('span');
        tag.className = 'tag';
        tag.textContent = 'Reserved';
        card.appendChild(tag);
      }
      function reserve() {
        card.style.opacity = '0.6';
        api('/api/gifts/' + g.id + '/reserve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: savedName() || 'Someone' })
        }).then(function (data) {
          card.style.opacity = '';
          if (data && data.gift) {
            Object.assign(g, data.gift);
            renderGifts(gifts);
          }
        }).catch(function () {
          card.style.opacity = '';
        });
      }
      card.addEventListener('click', reserve);
      card.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); reserve(); }
      });
      giftList.appendChild(card);
    });
  }

  function loadGifts() {
    api('/api/gifts').then(function (data) {
      renderGifts(data.gifts || []);
    }).catch(function () {
      giftList.textContent = '';
      var p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Could not load gifts right now.';
      giftList.appendChild(p);
    });
  }

  loadWishes();
  loadGifts();
})();
