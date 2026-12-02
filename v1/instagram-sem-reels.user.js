// ==UserScript==
// @name         Instagram sem Reels
// @description  Remove Reels, posts do feed, banners "usar o app", avisos do feed e o conteúdo da aba de busca
// @match        https://www.instagram.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==

(function () {
  "use strict";

  // true = só contorna em vermelho o que seria escondido (útil para testar)
  var DEBUG = false;

  // Por quanto tempo (ms) após abrir/trocar de página o script procura textos para esconder.
  // Depois disso o observador é desligado e o script fica sem custo nenhum.
  var JANELA_MS = 20000;

  // Endereços que devem voltar para o início:
  // /reels/, /reel/ID/ e a aba Reels de perfis (/usuario/reels/)
  // OBS: /explore/ NÃO está aqui, porque é a página da busca.
  var BLOQUEADO = /^\/reels?(\/|$)|^\/[^\/]+\/reels(\/|$)/;

  // Página da busca (barra de pesquisa + resultados)
  var EH_BUSCA = /^\/explore(\/search)?\/?$/;

  // Textos que devem sumir (português e inglês). Comparados com o texto inteiro do elemento.
  var TEXTOS = [
    // Faixa "Usar o app" / "Abrir no app"
    /^(abrir|abrir no app.*|abrir no aplicativo.*|usar o app|usar o aplicativo|open|open in app.*|open in the instagram app|use the app|get the app)$/i,
    // Aviso de fim do feed
    /^isso é tudo$/i,
    /^você viu todos os novos posts.*$/i,
    /^you.?re all caught up$/i,
    /^you.?ve seen all new posts.*$/i,
    // Título da seção de sugeridos
    /^posts? sugeridos?$/i,
    /^sugeridos para você$/i,
    /^suggested posts$/i,
    /^suggested for you$/i
  ];

  // Se um contêiner tiver algum destes, ele NÃO pode ser escondido
  // (protege a barra de navegação, o cabeçalho, os stories, o feed e a busca)
  var PROIBIDO = 'a[href^="/direct"], a[href^="/explore"], a[href^="/reels"], a[href="/"], a[href^="/stories/"], [role="menu"], [role="menuitem"], canvas, article, input';

  var ACAO = DEBUG ? "outline: 3px solid red !important;" : "display: none !important;";

  // Tudo que dá para esconder só com CSS fica aqui: o navegador faz isso
  // sozinho, sem nenhum custo de JavaScript.
  var CSS =
    // Botão/aba de Reels (barra inferior e perfis)
    'a[href^="/reels"], a[href^="/reel/"], a[href$="/reels/"] {' + ACAO + '}' +
    // Posts do feed na página principal (os stories continuam)
    'html.sem-reels-home article {' + ACAO + '}' +
    // Grade de conteúdo da busca (a barra de pesquisa e os resultados digitados ficam)
    'html.sem-reels-busca a[href*="/p/"], html.sem-reels-busca a[href*="/reel/"] {' + ACAO + '}' +
    // Ícone de carregamento na busca e na página inicial
    'html.sem-reels-busca [role="progressbar"], html.sem-reels-busca svg[aria-label^="Carregando"], html.sem-reels-busca svg[aria-label^="Loading"],' +
    'html.sem-reels-home [role="progressbar"], html.sem-reels-home svg[aria-label^="Carregando"], html.sem-reels-home svg[aria-label^="Loading"] {' + ACAO + '}';

  var ultimaRota = null;
  var observer = null;
  var observando = false;
  var janelaAte = 0;
  var timerScan = null;

  function injetarEstilo() {
    if (document.getElementById("sem-reels-estilo")) return;
    var style = document.createElement("style");
    style.id = "sem-reels-estilo";
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  // Tenta impedir o banner nativo do Safari ("Abrir no app Instagram").
  // Ele é desenhado pelo Safari, fora da página, então isso pode não bastar.
  function removerMetaBanner() {
    var m = document.querySelector('meta[name="apple-itunes-app"]');
    if (m) m.remove();
  }

  function ocultar(el) {
    if (el.getAttribute("data-sem-reels")) return;
    el.setAttribute("data-sem-reels", "1");
    if (DEBUG) {
      el.style.outline = "3px solid red";
    } else {
      el.style.setProperty("display", "none", "important");
    }
  }

  // Sobe na árvore até achar o contêiner inteiro do bloco,
  // sem engolir a navegação, o cabeçalho, os stories ou o feed.
  function subir(el) {
    var atual = el;
    while (atual.parentElement) {
      var pai = atual.parentElement;
      if (pai === document.body || pai === document.documentElement || pai.tagName === "MAIN") break;
      if (pai.querySelector(PROIBIDO)) break;
      if ((pai.textContent || "").length > 80) break;
      atual = pai;
      var pos = window.getComputedStyle(atual).position;
      if (pos === "fixed" || pos === "sticky") break;
    }
    return atual;
  }

  function casa(texto) {
    for (var i = 0; i < TEXTOS.length; i++) {
      if (TEXTOS[i].test(texto)) return true;
    }
    return false;
  }

  function esconderTextos() {
    if (!document.body) return;
    // 4 = NodeFilter.SHOW_TEXT
    var walker = document.createTreeWalker(document.body, 4);
    var alvos = [];
    var node;
    while ((node = walker.nextNode())) {
      var t = node.nodeValue.replace(/\s+/g, " ").trim();
      if (t && t.length < 80 && casa(t)) {
        var el = node.parentElement;
        if (el && !el.closest("[data-sem-reels]")) alvos.push(el);
      }
    }
    alvos.forEach(function (el) {
      ocultar(subir(el));
    });
  }

  // No máximo uma varredura a cada 250 ms, mesmo com muitas mudanças na página
  function agendarScan() {
    if (timerScan) return;
    timerScan = setTimeout(function () {
      timerScan = null;
      try { esconderTextos(); } catch (e) {}
    }, 250);
  }

  // Liga o observador por JANELA_MS; passado esse tempo ele se desliga sozinho
  function armarObservador() {
    janelaAte = Date.now() + JANELA_MS;
    if (!observer) {
      observer = new MutationObserver(function () {
        if (Date.now() > janelaAte) {
          observer.disconnect();
          observando = false;
          return;
        }
        removerMetaBanner();
        agendarScan();
      });
    }
    if (!observando) {
      observer.observe(document.documentElement, { childList: true, subtree: true });
      observando = true;
    }
    agendarScan();
  }

  // Só faz trabalho quando o endereço realmente muda
  function aoMudarRota() {
    var rota = location.pathname;
    if (rota === ultimaRota) return;
    ultimaRota = rota;

    if (BLOQUEADO.test(rota)) {
      location.replace("/");
      return;
    }
    var h = document.documentElement;
    var ehHome = rota === "/";
    var ehBusca = EH_BUSCA.test(rota);

    // O Instagram mantém a tela antiga por alguns segundos enquanto carrega a nova.
    // Se a regra de esconder fosse simplesmente desligada ao sair de uma página,
    // o conteúdo antigo apareceria nesse intervalo. Por isso, ao sair, o que estava
    // escondido é "congelado" como escondido de vez.
    if (h.classList.contains("sem-reels-home") && !ehHome) congelar("article");
    if (h.classList.contains("sem-reels-busca") && !ehBusca) congelar('a[href*="/p/"], a[href*="/reel/"]');

    h.classList.toggle("sem-reels-home", ehHome);
    h.classList.toggle("sem-reels-busca", ehBusca);
    removerMetaBanner();
    armarObservador();
  }

  function congelar(seletor) {
    var itens = document.querySelectorAll(seletor);
    for (var i = 0; i < itens.length; i++) ocultar(itens[i]);
  }

  injetarEstilo();
  aoMudarRota();

  // O Instagram troca de página sem recarregar. Formas de perceber isso:
  window.addEventListener("popstate", aoMudarRota);
  try {
    ["pushState", "replaceState"].forEach(function (metodo) {
      var original = history[metodo];
      history[metodo] = function () {
        var r = original.apply(this, arguments);
        aoMudarRota();
        return r;
      };
    });
  } catch (e) {}
  // Rede de segurança: só compara um texto, custo praticamente nulo
  setInterval(aoMudarRota, 100);

  // Ao voltar para o Safari depois de um tempo, procura de novo por uns segundos
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden) armarObservador();
  });
})();
