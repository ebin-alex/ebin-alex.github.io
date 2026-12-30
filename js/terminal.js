/*
 * [~] terminal — a tiny easter egg for people who read home pages with
 * the keyboard. Opens with the footer button, "~" anywhere on the page,
 * or the footer button on touch. Six small commands; nothing secret.
 */
(function () {
  'use strict';

  var dialog = document.getElementById('terminal');
  var openBtn = document.getElementById('term-open');
  var closeBtn = document.getElementById('term-close');
  var form = document.getElementById('term-form');
  var input = document.getElementById('term-input');
  var out = document.getElementById('term-out');
  if (!dialog || !openBtn || !closeBtn || !form || !input || !out) return;

  var LINKS = {
    work: './work/',
    logwise: 'https://github.com/ebin-alex/logwise',
    writing: './writing/',
    github: 'https://github.com/ebin-alex',
    contact: 'mailto:ebin@ebinalex.tech'
  };
  var LOCAL = { work: true, writing: true, contact: true };

  var history = [];
  var hIndex = 0;
  var seen = false;

  function print(text, cls) {
    var row = document.createElement('div');
    if (cls) row.className = cls;
    row.textContent = text;
    out.appendChild(row);
    out.scrollTop = out.scrollHeight;
  }

  function printPrompt(cmd) {
    var row = document.createElement('div');
    var p = document.createElement('span');
    p.className = 'acc';
    p.textContent = 'ebin@kochi:~$ ';
    row.appendChild(p);
    row.appendChild(document.createTextNode(cmd));
    out.appendChild(row);
    out.scrollTop = out.scrollHeight;
  }

  function pad(s, n) {
    while (s.length < n) s += ' ';
    return s;
  }

  function num(n) {
    return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  function rackStatus() {
    return window.RACK && window.RACK.status ? window.RACK.status() : null;
  }

  function fmtDuration(seconds) {
    var s = Math.max(0, Math.floor(seconds));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  function kochiTime() {
    try {
      return new Date().toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }) + ' IST (UTC+5:30)';
    } catch (e) {
      return new Date().toString();
    }
  }

  var COMMANDS = {
    help: function () {
      print('commands:', 'dim');
      [
        ['help', 'this list'],
        ['whoami', 'who is behind the rack'],
        ['ls', 'what is in here'],
        ['open <x>', 'work | logwise | writing | github | contact'],
        ['status', 'fleet status right now'],
        ['uptime', 'how long this tab has been up'],
        ['fix', 'run the playbook now'],
        ['date', 'current time in kochi'],
        ['clear', 'clear the screen'],
        ['exit', 'close the terminal']
      ].forEach(function (row) {
        print('  ' + pad(row[0], 12) + row[1]);
      });
    },

    whoami: function () {
      print('ebin alex — linux systems administrator', 'acc');
      print('kochi, in (UTC+5:30) · open to infrastructure & automation work');
      print('2,000+ servers · automation · local AI · datacenter ops', 'dim');
    },

    ls: function () {
      print('work/      logwise/    writing/    github/     contact');
      print('2,000 LEDs in the fleet. try: open logwise', 'dim');
    },

    open: function (args) {
      var key = (args[0] || '').toLowerCase();
      if (key === 'resume' || key === 'cv') key = 'work';
      if (!LINKS[key]) {
        print("open: no such thing '" + (args[0] || '') + "' — try: work, logwise, writing, github, contact", 'warn');
        return;
      }
      if (LOCAL[key]) {
        print('opening ' + LINKS[key] + ' …', 'dim');
        window.location.href = LINKS[key];
      } else {
        print('opening ' + LINKS[key] + ' …', 'dim');
        var w = window.open(LINKS[key], '_blank', 'noopener');
        if (w) w.opener = null;
      }
    },

    cd: function (args) {
      COMMANDS.open(args);
    },

    status: function () {
      var s = rackStatus();
      if (!s) {
        print('rack.js is not loaded — the fleet is a static picture right now.', 'dim');
        return;
      }
      var label = s.alerts === 0 ? 'all systems operational' : s.alerts + ' alert' + (s.alerts === 1 ? '' : 's');
      print('fleet:    ' + num(s.fleet) + ' LEDs (' + num(s.fleet) + ' servers)');
      print('state:    ' + label, s.alerts === 0 ? 'acc' : 'warn');
      print('resolved: ' + num(s.resolved) + ' since you opened this tab', 'dim');
      if (s.sweeping) print('playbook: sweeping the rack now', 'dim');
    },

    uptime: function () {
      var s = rackStatus();
      if (!s) {
        print('up ' + fmtDuration(performance.now() / 1000));
        return;
      }
      print('up ' + fmtDuration(s.elapsed) + ' · ' + num(s.fleet) + ' LEDs · ' + s.alerts + ' alert' + (s.alerts === 1 ? '' : 's') + ' · ' + num(s.resolved) + ' resolved');
    },

    fix: function () {
      var s = rackStatus();
      if (!s) {
        print('nothing to run — rack.js is not loaded.', 'dim');
        return;
      }
      if (s.reduced) {
        print('motion is reduced on this device — the fleet is parked, nothing to fix.', 'dim');
        return;
      }
      if (s.sweeping) {
        print('playbook already running — watch the wave.', 'dim');
        return;
      }
      var started = window.RACK.runPlaybook();
      if (started) {
        print(s.alerts ? 'playbook dispatched — ' + s.alerts + ' alert' + (s.alerts === 1 ? '' : 's') + ' will clear as the wave passes.' : 'playbook dispatched — health check sweeping the rack.', 'acc');
      } else {
        print('playbook could not start — try clicking the wordmark.', 'warn');
      }
    },

    playbook: function () {
      COMMANDS.fix();
    },

    date: function () {
      print(kochiTime());
    },

    clear: function () {
      out.textContent = '';
    },

    exit: function () {
      dialog.close();
    },

    quit: function () {
      dialog.close();
    },

    sudo: function () {
      print("nice try — you're not in the sudoers file. this incident has been logged.", 'warn');
    }
  };

  function run(raw) {
    var value = String(raw == null ? '' : raw).trim();
    printPrompt(value);
    if (!value) return;

    history.push(value);
    hIndex = history.length;

    if (/^rm\s+-[a-z]*r[a-z]*f?\s+\/(\s|$)/i.test(value) || value === 'rm -rf /') {
      print('refused: this is production.', 'err');
      return;
    }

    var parts = value.split(/\s+/);
    var cmd = parts.shift().toLowerCase();
    var fn = COMMANDS[cmd];
    if (typeof fn !== 'function') {
      print("command not found: " + cmd + " — try 'help'", 'warn');
      return;
    }
    fn(parts);
  }

  function open() {
    if (dialog.open) return;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    if (!seen) {
      seen = true;
      print('ebin.alex terminal — type \'help\' to look around.', 'dim');
      print('');
    }
    input.focus();
  }

  function close() {
    if (!dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  dialog.addEventListener('close', function () {
    openBtn.focus();
  });
  dialog.addEventListener('click', function (evt) {
    if (evt.target === dialog) input.focus();
  });

  form.addEventListener('submit', function (evt) {
    evt.preventDefault();
    var value = input.value;
    input.value = '';
    run(value);
  });

  input.addEventListener('keydown', function (evt) {
    if (evt.key === 'ArrowUp') {
      if (history.length && hIndex > 0) {
        hIndex--;
        input.value = history[hIndex];
      }
      evt.preventDefault();
    } else if (evt.key === 'ArrowDown') {
      if (hIndex < history.length - 1) {
        hIndex++;
        input.value = history[hIndex];
      } else {
        hIndex = history.length;
        input.value = '';
      }
      evt.preventDefault();
    }
  });

  // "~" anywhere on the page opens the terminal (unless you're typing somewhere).
  document.addEventListener('keydown', function (evt) {
    if (evt.key !== '~' && evt.key !== '`') return;
    if (dialog.open) return;
    var t = evt.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (evt.metaKey || evt.ctrlKey || evt.altKey) return;
    evt.preventDefault();
    open();
  });
})();
