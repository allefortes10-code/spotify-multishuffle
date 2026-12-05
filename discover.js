/* MultiShuffle Discover — Hybrid recommendation engine.
   Uses the user's selected Spotify playlists as seeds and Last.fm similarity data.
   Last.fm application API key is supplied by the user and stored locally in this browser.
*/
(() => {
  "use strict";

  const LASTFM_ROOT = "https://ws.audioscrobbler.com/2.0/";
  const KEY_STORAGE = "ms_lastfm_api_key";
  const FEEDBACK_STORAGE = "ms_discover_feedback";
  const $ = (id) => document.getElementById(id);
  const normalize = (value) => String(value || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms));

  let recommendations = [];
  let running = false;

  const savedKey = localStorage.getItem(KEY_STORAGE);
  if (savedKey) $("lastfmKey").value = savedKey;

  $("saveLastfmKey").addEventListener("click", () => {
    const key = $("lastfmKey").value.trim();
    if (!key) {
      localStorage.removeItem(KEY_STORAGE);
      setStatus("Chave removida deste navegador.");
      return;
    }
    if (!/^[a-f0-9]{32}$/i.test(key)) {
      setStatus("A chave parece inválida. A chave de API do Last.fm normalmente contém 32 caracteres hexadecimais.", true);
      return;
    }
    localStorage.setItem(KEY_STORAGE, key);
    setStatus("Chave salva neste navegador. Ela não é enviada ao MultiShuffle, apenas ao Last.fm.");
  });

  function setStatus(message, error = false) {
    const node = $("discoverStatus");
    node.textContent = message;
    node.className = "status" + (error ? " err" : "");
  }

  function getFeedback() {
    try { return JSON.parse(localStorage.getItem(FEEDBACK_STORAGE) || "{}"); }
    catch { return {}; }
  }

  function saveFeedback(trackKey, value) {
    const data = getFeedback();
    data[trackKey] = value;
    localStorage.setItem(FEEDBACK_STORAGE, JSON.stringify(data));
    renderRecommendations();
    setStatus(value === "like" ? "Preferência registrada: você gostou desta recomendação." : "Preferência registrada. Vamos reduzir recomendações semelhantes a esta.");
  }

  async function lastfm(method, params = {}) {
    const apiKey = $("lastfmKey").value.trim() || localStorage.getItem(KEY_STORAGE);
    if (!apiKey) throw new Error("Adicione uma chave de API do Last.fm para ativar as recomendações.");
    const query = new URLSearchParams({
      method,
      api_key: apiKey,
      format: "json",
      autocorrect: "1",
      ...params
    });
    let data;
    try {
      const response = await fetch(LASTFM_ROOT + "?" + query.toString());
      if (!response.ok) throw new Error("Last.fm respondeu com HTTP " + response.status + ".");
      data = await response.json();
    } catch (corsOrNetworkError) {
      // Last.fm also documents JSONP; use it when browser CORS blocks fetch().
      data = await new Promise((resolve, reject) => {
        const callbackName = "msLastfm_" + Math.random().toString(36).slice(2);
        const script = document.createElement("script");
        const timeout = setTimeout(() => finish(new Error("Tempo esgotado ao consultar o Last.fm.")), 12000);
        const finish = (error, value) => {
          clearTimeout(timeout);
          delete window[callbackName];
          script.remove();
          error ? reject(error) : resolve(value);
        };
        window[callbackName] = value => finish(null, value);
        script.onerror = () => finish(new Error("Não foi possível acessar o Last.fm. Verifique sua conexão."));
        query.set("callback", callbackName);
        script.src = LASTFM_ROOT + "?" + query.toString();
        document.head.appendChild(script);
      });
    }
    if (data.error) throw new Error("Last.fm: " + (data.message || "erro " + data.error));
    return data;
  }

  async function spotifySearch(query) {
    const url = "/search?" + new URLSearchParams({ q: query, type: "track", limit: "10" });
    try {
      const data = await api(url);
      return data.tracks?.items || [];
    } catch (error) {
      if (/429|rate limit/i.test(error.message)) {
        await wait(1200);
        const data = await api(url);
        return data.tracks?.items || [];
      }
      throw error;
    }
  }

  async function mapLimit(items, limit, worker) {
    const results = new Array(items.length);
    let cursor = 0;
    const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        try { results[index] = await worker(items[index], index); }
        catch (error) { results[index] = { _error: error.message }; }
      }
    });
    await Promise.all(runners);
    return results;
  }

  function playlistKey(track) {
    return normalize(track.name) + "::" + normalize((track.artists || []).map(a => a.name).join(" "));
  }

  function makeCandidate(track, source, similarity, seedArtist) {
    if (!track?.id || !track.name || !track.artists?.length) return null;
    const value = Math.max(0, Math.min(1, Number(similarity) || 0));
    const isTrackMatch = source.startsWith("Faixa semelhante");
    return {
      ...track,
      _source: source,
      _similarity: value,
      _artistSimilarity: isTrackMatch ? 0 : value,
      _trackSimilarity: isTrackMatch ? value : 0,
      _seedArtist: seedArtist || "",
      _key: playlistKey(track)
    };
  }

  function addCandidate(map, candidate) {
    if (!candidate) return;
    const previous = map.get(candidate.id);
    if (!previous) {
      map.set(candidate.id, candidate);
      return;
    }
    previous._artistSimilarity = Math.max(previous._artistSimilarity || 0, candidate._artistSimilarity || 0);
    previous._trackSimilarity = Math.max(previous._trackSimilarity || 0, candidate._trackSimilarity || 0);
    previous._similarity = Math.max(previous._artistSimilarity, previous._trackSimilarity);
    if (previous._source !== candidate._source) previous._source = "Artistas + faixas semelhantes";
  }

  function artistName(track) {
    return track.artists?.[0]?.name || "";
  }

  function renderRecommendations() {
    const host = $("recommendations");
    const feedback = getFeedback();
    if (!recommendations.length) {
      host.innerHTML = '<p class="muted">Suas descobertas aparecerão aqui.</p>';
      $("discoverCount").textContent = "0";
      return;
    }
    const sorted = [...recommendations].sort((a, b) => b._score - a._score);
    $("discoverCount").textContent = sorted.length;
    host.innerHTML = sorted.map((track, index) => {
      const key = track._key;
      const vote = feedback[key] || "";
      const image = track.album?.images?.[2]?.url || track.album?.images?.[0]?.url || "";
      const score = Math.round(track._score * 100);
      const artist = track.artists.map(a => a.name).join(", ");
      const href = track.external_urls?.spotify || "https://open.spotify.com/search/" + encodeURIComponent(track.name + " " + artist);
      return '<article class="discovery-track">' +
        '<img src="' + esc(image) + '" alt="" loading="lazy">' +
        '<div class="discovery-info"><strong>' + esc(track.name) + '</strong>' +
        '<span>' + esc(artist) + '</span>' +
        '<small>' + esc(track._source) + ' · Afinidade ' + score + '%</small>' +
        '<div class="discovery-actions"><a class="btn alt" href="' + esc(href) + '" target="_blank" rel="noopener">Ouvir no Spotify ↗</a>' +
        '<button class="vote-btn ' + (vote === "like" ? "voted" : "") + '" data-vote="like" data-key="' + esc(key) + '" aria-label="Gostei desta recomendação">♥ Gostei</button>' +
        '<button class="vote-btn ' + (vote === "dislike" ? "voted" : "") + '" data-vote="dislike" data-key="' + esc(key) + '" aria-label="Não gostei desta recomendação">✕</button></div></div></article>';
    }).join("");
    host.querySelectorAll("[data-vote]").forEach(button => {
      button.addEventListener("click", () => saveFeedback(button.dataset.key, button.dataset.vote));
    });
  }

  async function discover() {
    if (running) return;
    if (!token) {
      setStatus("Conecte sua conta Spotify antes de iniciar a descoberta.", true);
      return;
    }
    if (!chosen.size) {
      setStatus("Selecione pelo menos uma playlist no MultiShuffle.", true);
      return;
    }
    const apiKey = $("lastfmKey").value.trim() || localStorage.getItem(KEY_STORAGE);
    if (!apiKey) {
      setStatus("Primeiro, informe sua chave de API gratuita do Last.fm.", true);
      $("lastfmKey").focus();
      return;
    }

    running = true;
    $("discoverButton").disabled = true;
    $("discoverButton").textContent = "Analisando suas playlists…";
    $("recommendations").innerHTML = "";
    recommendations = [];

    try {
      const selected = pls.filter(playlist => chosen.has(playlist.id));
      const allTracks = [];
      const inaccessiblePlaylists = [];
      for (const playlist of selected) {
        setStatus("Analisando a playlist: " + playlist.name + "…");
        try {
          const items = await getTracks(playlist.id);
          allTracks.push(...items);
        } catch (error) {
          inaccessiblePlaylists.push(playlist.name);
        }
      }
      const uniqueTracks = [...new Map(allTracks.map(track => [track.id, track])).values()];
      if (!uniqueTracks.length) {
        throw new Error("O Spotify não liberou as faixas das playlists selecionadas. Em alguns tipos de playlist, a API só permite ler o conteúdo quando você é proprietário ou colaborador.");
      }

      const knownTrackIds = new Set(uniqueTracks.map(track => track.id));
      const artistCounts = new Map();
      uniqueTracks.forEach(track => (track.artists || []).forEach(artist => {
        if (!artist.name) return;
        const key = normalize(artist.name);
        const entry = artistCounts.get(key) || { name: artist.name, count: 0 };
        entry.count += 1;
        artistCounts.set(key, entry);
      }));
      const seedArtists = [...artistCounts.values()]
        .sort((a, b) => b.count - a.count)
        .slice(0, 8);
      const seedTracks = uniqueTracks
        .filter(track => track.name && track.artists?.length)
        .sort((a, b) => (artistCounts.get(normalize(artistName(b)))?.count || 0) - (artistCounts.get(normalize(artistName(a)))?.count || 0))
        .slice(0, 8);

      setStatus("Perfil musical criado com " + uniqueTracks.length + " faixas e " + artistCounts.size + " artistas. Buscando artistas e músicas semelhantes…");

      const artistResults = await mapLimit(seedArtists, 3, async seed => {
        const data = await lastfm("artist.getSimilar", { artist: seed.name, limit: "12" });
        return { seed, artists: data.similarartists?.artist || [] };
      });
      const similarArtistMap = new Map();
      artistResults.forEach(result => {
        if (result?._error) return;
        for (const artist of result.artists) {
          const key = normalize(artist.name);
          if (!key) continue;
          const current = similarArtistMap.get(key) || { name: artist.name, match: 0, seeds: [] };
          current.match = Math.max(current.match, Number(artist.match) || 0);
          current.seeds.push(result.seed.name);
          similarArtistMap.set(key, current);
        }
      });

      const trackResults = await mapLimit(seedTracks, 3, async seed => {
        const data = await lastfm("track.getSimilar", {
          artist: artistName(seed),
          track: seed.name,
          limit: "8"
        });
        return { seed, tracks: data.similartracks?.track || [] };
      });

      const seedTagResults = await mapLimit(seedArtists.slice(0, 6), 3, async seed => {
        const data = await lastfm("artist.getTopTags", { artist: seed.name });
        const tags = (data.toptags?.tag || []).slice(0, 12)
          .map(tag => normalize(tag.name)).filter(Boolean);
        return { seed: seed.name, tags };
      });
      const tagWeights = new Map();
      seedTagResults.forEach(result => {
        if (result?._error) return;
        result.tags.forEach(tag => tagWeights.set(tag, (tagWeights.get(tag) || 0) + 1));
      });
      const profileTags = [...tagWeights.entries()]
        .sort((a, b) => b[1] - a[1]).slice(0, 12).map(([tag]) => tag);

      const candidateMap = new Map();
      const artistCandidates = [...similarArtistMap.values()]
        .filter(artist => artist.match >= 0.18 && !artistCounts.has(normalize(artist.name)))
        .sort((a, b) => b.match - a.match)
        .slice(0, 18);

      setStatus("Encontramos " + artistCandidates.length + " artistas relacionados. Procurando faixas no catálogo do Spotify…");
      const artistSearchResults = await mapLimit(artistCandidates, 3, async artist => {
        const tracks = await spotifySearch('artist:"' + artist.name.replace(/"/g, "") + '"');
        return { artist, tracks };
      });
      artistSearchResults.forEach(result => {
        if (result?._error) return;
        result.tracks.forEach(track => addCandidate(candidateMap,
          makeCandidate(track, "Artista semelhante a " + result.artist.seeds[0], result.artist.match, result.artist.name)));
      });

      const similarTrackCandidates = [];
      trackResults.forEach(result => {
        if (result?._error) return;
        result.tracks.forEach(track => similarTrackCandidates.push({
          name: track.name,
          artist: track.artist?.name || track.artist,
          match: Number(track.match) || 0,
          seed: result.seed.name
        }));
      });
      const trackSearchResults = await mapLimit(similarTrackCandidates.slice(0, 24), 3, async candidate => {
        const query = 'track:"' + candidate.name.replace(/"/g, "") + '" artist:"' + String(candidate.artist).replace(/"/g, "") + '"';
        const found = await spotifySearch(query);
        const exact = found.find(track =>
          normalize(track.name) === normalize(candidate.name) &&
          track.artists?.some(artist => normalize(artist.name) === normalize(candidate.artist))
        );
        return { candidate, track: exact || found[0] };
      });
      trackSearchResults.forEach(result => {
        if (result?._error || !result.track) return;
        addCandidate(candidateMap, makeCandidate(
          result.track,
          "Faixa semelhante a " + result.candidate.seed,
          result.candidate.match,
          result.candidate.artist
        ));
      });

      const feedback = getFeedback();
      const candidates = [...candidateMap.values()].filter(track => !knownTrackIds.has(track.id));
      const candidateArtistNames = [...new Set(candidates.map(track => artistName(track)).filter(Boolean))].slice(0, 16);
      setStatus("Comparando tags musicais de " + candidateArtistNames.length + " artistas com o seu perfil…");
      const candidateTagResults = await mapLimit(candidateArtistNames, 3, async artist => {
        const data = await lastfm("artist.getTopTags", { artist });
        return { artist, tags: (data.toptags?.tag || []).slice(0, 15).map(tag => normalize(tag.name)).filter(Boolean) };
      });
      const candidateTagMap = new Map(candidateTagResults.filter(result => !result?._error)
        .map(result => [normalize(result.artist), result.tags]));
      candidates.forEach(track => {
        const candidateArtist = normalize(artistName(track));
        const candidateTags = candidateTagMap.get(candidateArtist) || [];
        const overlap = candidateTags.filter(tag => profileTags.includes(tag)).length;
        const tagScore = profileTags.length ? Math.min(1, overlap / Math.min(5, profileTags.length)) : 0;
        const artistSignal = track._artistSimilarity || 0;
        const trackSignal = track._trackSimilarity || 0;
        const hasArtistSignal = artistSignal > 0;
        const hasTrackSignal = trackSignal > 0;
        const hasTagSignal = candidateTags.length > 0;
        const weight = (hasArtistSignal ? 0.45 : 0) + (hasTrackSignal ? 0.40 : 0) + (hasTagSignal ? 0.15 : 0);
        const hybridScore = weight
          ? ((artistSignal * (hasArtistSignal ? 0.45 : 0)) +
             (trackSignal * (hasTrackSignal ? 0.40 : 0)) +
             (tagScore * (hasTagSignal ? 0.15 : 0))) / weight
          : track._similarity;
        const vote = feedback[track._key];
        const artistVote = Object.entries(feedback).some(([key, value]) =>
          value === "like" && key.endsWith("::" + candidateArtist));
        const dislikeArtist = Object.entries(feedback).some(([key, value]) =>
          value === "dislike" && key.endsWith("::" + candidateArtist));
        track._score = Math.max(0, Math.min(1,
          hybridScore + (artistVote ? 0.10 : 0) -
          (vote === "dislike" || dislikeArtist ? 0.35 : 0) +
          (vote === "like" ? 0.10 : 0)
        ));
      });

      recommendations = candidates
        .filter(track => track._score > 0.12)
        .sort((a, b) => b._score - a._score)
        .slice(0, 40);

      if (!recommendations.length) {
        setStatus("Não encontramos recomendações suficientes. Tente selecionar playlists com mais faixas ou confira a chave do Last.fm.", true);
      } else {
        const skippedNote = inaccessiblePlaylists.length
          ? " Não foi possível ler: " + inaccessiblePlaylists.join(", ") + "."
          : "";
        setStatus("Concluído: " + uniqueTracks.length + " faixas analisadas, " + seedArtists.length + " artistas usados como referência e " + recommendations.length + " recomendações encontradas." + skippedNote);
      }
      renderRecommendations();
    } catch (error) {
      setStatus(error.message || "Não foi possível concluir a descoberta.", true);
    } finally {
      running = false;
      $("discoverButton").disabled = false;
      $("discoverButton").textContent = "✦ Descobrir músicas";
    }
  }

  $("discoverButton").addEventListener("click", discover);
  $("clearFeedback").addEventListener("click", () => {
    localStorage.removeItem(FEEDBACK_STORAGE);
    renderRecommendations();
    setStatus("Preferências de descoberta apagadas deste navegador.");
  });
  $("lastfmKey").addEventListener("keydown", event => {
    if (event.key === "Enter") $("saveLastfmKey").click();
  });
})();