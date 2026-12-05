import Link from 'next/link'
import Head from 'next/head'
import {useEffect,useState} from 'react'
import {supabase} from '../lib/supabaseClient'

export default function Home() {
  const [connected,setConnected]=useState(false)
  useEffect(()=>{supabase.auth.getUser().then(({data})=>setConnected(!!data.user))},[])
  return (
    <>
      <Head>
        <title>Weshbien2 — Des gens, des histoires, du lien</title>
        <meta name="description" content="Découvre des profils, partage tes moments, pose tes questions et échange avec la communauté Weshbien2." />
        <meta name="robots" content="index,follow,max-image-preview:large" />
        <meta name="google-site-verification" content="HyKeI1FceH4iGYuGiDdCkeu0BcnbChrLE0ZOfWwgb7o" />
        <link rel="canonical" href="https://weshbien2-production.up.railway.app/" />
        <meta property="og:locale" content="fr_FR" />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Weshbien2" />
        <meta property="og:title" content="Weshbien2 — Des gens, des histoires, du lien" />
        <meta property="og:description" content="Découvre une communauté, partage tes moments et échange avec des personnes." />
        <meta property="og:url" content="https://weshbien2-production.up.railway.app/" />
        <meta name="twitter:card" content="summary" />
        <meta name="twitter:title" content="Weshbien2 — Des gens, des histoires, du lien" />
        <meta name="twitter:description" content="Découvre une communauté, partage tes moments et échange avec des personnes dans un espace convivial." />
        <script type="application/ld+json" dangerouslySetInnerHTML={{__html:JSON.stringify({
          "@context":"https://schema.org","@type":"WebSite","name":"Weshbien2",
          "url":"https://weshbien2-production.up.railway.app/",
          "description":"Un réseau social pour découvrir une communauté, partager des moments et échanger.",
          "inLanguage":"fr-FR"
        })}} />
      </Head>
      <main className="site-shell home-redesign">
        <header className="topbar home-topbar">
          <Link href="/" className="brand" aria-label="weshbien2, accueil">
            <span className="brand-mark">w</span><span>weshbien2<span className="brand-dot">.</span></span>
          </Link>
          <nav className="top-nav" aria-label="Navigation principale">
            <Link href="/feed">Actualités</Link>
            <Link href="/questions">Questions</Link>
            <Link href="/explore">Découvrir</Link>
            <Link href="/inbox">Messages</Link>
            <Link href={connected?"/feed":"/auth"} className="nav-login">{connected?"Mon espace":"Se connecter"}</Link>
          </nav>
        </header>

        <section className="home-hero">
          <div className="home-hero-copy">
            <div className="home-kicker"><span className="home-kicker-dot"/> UN ESPACE POUR ÊTRE SOI-MÊME</div>
            <h1>Et si une simple<br/>discussion changeait<br/><em>ta journée&nbsp;?</em></h1>
            <p>Fais de nouvelles connaissances, partage ce qui te ressemble et retrouve des personnes avec qui parler. Bienvenue dans ta communauté.</p>
            <div className="home-hero-actions">
              <Link href={connected?"/feed":"/auth"} className="home-main-button">{connected?"Accéder à mon espace":"Rejoindre Weshbien2"} <span>↗</span></Link>
              <Link href="/explore" className="home-quiet-link">Explorer la communauté <span>→</span></Link>
            </div>
            <div className="home-values"><span>✦ Des profils à découvrir</span><span>✦ Des échanges à ton rythme</span></div>
          </div>
          <div className="home-visual" aria-label="Illustration de la communauté Weshbien2">
            <div className="home-visual-glow"/>
            <div className="home-orbit home-orbit-a"/><div className="home-orbit home-orbit-b"/>
            <div className="home-mini-card mini-card-one"><span className="mini-avatar mini-lilac">L</span><span><b>Une nouvelle rencontre</b><small>Et si tu disais bonjour ?</small></span><i>✦</i></div>
            <div className="home-chat-window">
              <div className="home-chat-top"><span className="home-chat-logo">w.</span><span><b>Les discussions</b><small>Les liens commencent ici</small></span><i>•••</i></div>
              <div className="home-chat-divider">AUJOURD’HUI</div>
              <div className="home-message-row"><span className="mini-avatar mini-cyan">M</span><div><b>membre</b><p>Salut ! Qu’est-ce qui t’amène ici ?</p></div></div>
              <div className="home-message-own">Je viens faire de belles rencontres 😊</div>
              <div className="home-message-row"><span className="mini-avatar mini-pink">A</span><div><b>membre</b><p>Alors tu es au bon endroit !</p></div></div>
              <div className="home-chat-compose"><span>Écris ton message…</span><b>↑</b></div>
            </div>
            <div className="home-mini-card mini-card-two"><span className="mini-heart">♡</span><span><b>Partage tes moments</b><small>Photos, idées et discussions</small></span></div>
            <span className="home-spark home-spark-one">✳</span><span className="home-spark home-spark-two">✦</span>
          </div>
        </section>

        <section className="home-discover">
          <div className="home-section-intro"><span>BIENVENUE CHEZ TOI</span><h2>Un même endroit.<br/><em>Des milliers de façons</em> de se connecter.</h2><p>Que tu aies envie de discuter, de partager ou simplement de découvrir, tu trouveras ton espace.</p></div>
          <div className="home-feature-list">
            <Link href="/explore" className="home-feature home-feature-purple"><span className="home-feature-number">01 / DÉCOUVRIR</span><span className="home-feature-symbol">⌕</span><h3>De nouveaux visages,<br/>de nouvelles histoires.</h3><p>Parcours les profils et fais connaissance à ton rythme.</p><b>Explorer les profils <span>↗</span></b></Link>
            <Link href="/feed" className="home-feature home-feature-pink"><span className="home-feature-number">02 / PARTAGER</span><span className="home-feature-symbol">✳</span><h3>Ce que tu penses<br/>mérite d’être partagé.</h3><p>Publie tes moments, réagis et prends part aux échanges.</p><b>Voir le fil d’actualité <span>↗</span></b></Link>
            <Link href="/inbox" className="home-feature home-feature-blue"><span className="home-feature-number">03 / DISCUTER</span><span className="home-feature-symbol">↗</span><h3>Une conversation<br/>peut tout commencer.</h3><p>Retrouve tes messages et garde le lien avec tes amis.</p><b>Ouvrir les messages <span>↗</span></b></Link>
          </div>
        </section>

        <section className="home-question-band">
          <div><span>TA PLACE EST ICI</span><h2>Pas besoin d’être quelqu’un d’autre.<br/><em>Viens comme tu es.</em></h2><p>Crée ton compte et commence à écrire la suite de ton histoire.</p></div>
          <Link href={connected?"/feed":"/auth"}>{connected?"Mon espace":"Créer mon compte"} <span>↗</span></Link>
          <div className="home-band-orb"/>
        </section>
        <footer className="site-footer home-footer"><Link href="/" className="footer-brand">weshbien2.</Link><span>Des gens, des histoires, du lien.</span><div><Link href="/security">Sécurité</Link><Link href="/guide">Guide</Link><Link href="/auth">Nous rejoindre ↗</Link></div></footer>
      </main>
    </>
  )
}
