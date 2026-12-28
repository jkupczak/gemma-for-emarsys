( () => {
    "use strict";
    var e, v = {}, h = {};
    function t(e) {
        var a = h[e];
        if (void 0 !== a)
            return a.exports;
        var r = h[e] = {
            id: e,
            loaded: !1,
            exports: {}
        };
        return v[e].call(r.exports, r, r.exports, t),
        r.loaded = !0,
        r.exports
    }
    t.m = v,
    e = [],
    t.O = (a, r, o, l) => {
        if (!r) {
            var n = 1 / 0;
            for (i = 0; i < e.length; i++) {
                for (var [r,o,l] = e[i], u = !0, f = 0; f < r.length; f++)
                    (!1 & l || n >= l) && Object.keys(t.O).every(b => t.O[b](r[f])) ? r.splice(f--, 1) : (u = !1,
                    l < n && (n = l));
                if (u) {
                    e.splice(i--, 1);
                    var s = o();
                    void 0 !== s && (a = s)
                }
            }
            return a
        }
        l = l || 0;
        for (var i = e.length; i > 0 && e[i - 1][2] > l; i--)
            e[i] = e[i - 1];
        e[i] = [r, o, l]
    }
    ,
    t.n = e => {
        var a = e && e.__esModule ? () => e.default : () => e;
        return t.d(a, {
            a
        }),
        a
    }
    ,
    t.d = (e, a) => {
        for (var r in a)
            t.o(a, r) && !t.o(e, r) && Object.defineProperty(e, r, {
                enumerable: !0,
                get: a[r]
            })
    }
    ,
    t.f = {},
    t.e = e => Promise.all(Object.keys(t.f).reduce( (a, r) => (t.f[r](e, a),
    a), [])),
    t.u = e => e + ".js",
    t.miniCssF = e => {}
    ,
    t.o = (e, a) => Object.prototype.hasOwnProperty.call(e, a),
    ( () => {
        var e = {}
          , a = "content-blocks-client:";
        t.l = (r, o, l, i) => {
            if (e[r])
                e[r].push(o);
            else {
                var n, u;
                if (void 0 !== l)
                    for (var f = document.getElementsByTagName("script"), s = 0; s < f.length; s++) {
                        var c = f[s];
                        if (c.getAttribute("src") == r || c.getAttribute("data-webpack") == a + l) {
                            n = c;
                            break
                        }
                    }
                n || (u = !0,
                (n = document.createElement("script")).type = "module",
                n.charset = "utf-8",
                t.nc && n.setAttribute("nonce", t.nc),
                n.setAttribute("data-webpack", a + l),
                n.src = t.tu(r)),
                e[r] = [o];
                var d = (_, b) => {
                    n.onerror = n.onload = null,
                    clearTimeout(p);
                    var g = e[r];
                    if (delete e[r],
                    n.parentNode && n.parentNode.removeChild(n),
                    g && g.forEach(m => m(b)),
                    _)
                        return _(b)
                }
                  , p = setTimeout(d.bind(null, void 0, {
                    type: "timeout",
                    target: n
                }), 12e4);
                n.onerror = d.bind(null, n.onerror),
                n.onload = d.bind(null, n.onload),
                u && document.head.appendChild(n)
            }
        }
    }
    )(),
    t.r = e => {
        typeof Symbol < "u" && Symbol.toStringTag && Object.defineProperty(e, Symbol.toStringTag, {
            value: "Module"
        }),
        Object.defineProperty(e, "__esModule", {
            value: !0
        })
    }
    ,
    t.nmd = e => (e.paths = [],
    e.children || (e.children = []),
    e),
    ( () => {
        var e;
        t.tt = () => (void 0 === e && (e = {
            createScriptURL: a => a
        },
        typeof trustedTypes < "u" && trustedTypes.createPolicy && (e = trustedTypes.createPolicy("angular#bundler", e))),
        e)
    }
    )(),
    t.tu = e => t.tt().createScriptURL(e),
    t.p = "https://client-version.cf.emarsys.net/content-blocks-client/latest/scripts/",
    ( () => {
        var e = {
            121: 0
        };
        t.f.j = (o, l) => {
            var i = t.o(e, o) ? e[o] : void 0;
            if (0 !== i)
                if (i)
                    l.push(i[2]);
                else if (121 != o) {
                    var n = new Promise( (c, d) => i = e[o] = [c, d]);
                    l.push(i[2] = n);
                    var u = t.p + t.u(o)
                      , f = new Error;
                    t.l(u, c => {
                        if (t.o(e, o) && (0 !== (i = e[o]) && (e[o] = void 0),
                        i)) {
                            var d = c && ("load" === c.type ? "missing" : c.type)
                              , p = c && c.target && c.target.src;
                            f.message = "Loading chunk " + o + " failed.\n(" + d + ": " + p + ")",
                            f.name = "ChunkLoadError",
                            f.type = d,
                            f.request = p,
                            i[1](f)
                        }
                    }
                    , "chunk-" + o, o)
                } else
                    e[o] = 0
        }
        ,
        t.O.j = o => 0 === e[o];
        var a = (o, l) => {
            var f, s, [i,n,u] = l, c = 0;
            if (i.some(p => 0 !== e[p])) {
                for (f in n)
                    t.o(n, f) && (t.m[f] = n[f]);
                if (u)
                    var d = u(t)
            }
            for (o && o(l); c < i.length; c++)
                t.o(e, s = i[c]) && e[s] && e[s][0](),
                e[s] = 0;
            return t.O(d)
        }
          , r = self.webpackChunkcontent_blocks_client = self.webpackChunkcontent_blocks_client || [];
        r.forEach(a.bind(null, 0)),
        r.push = a.bind(null, r.push.bind(r))
    }
    )()
}
)();
