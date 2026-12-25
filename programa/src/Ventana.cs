// Mochicord. Copyright (C) 2026 ccrccne. SPDX-License-Identifier: GPL-3.0-or-later
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using Path = System.IO.Path;
using System.Reflection;
using System.Threading;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;

namespace Mochicord
{
    static class Textos
    {
        public static bool Es = CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "es";

        static readonly Dictionary<string, string[]> Todos = new Dictionary<string, string[]>
        {
            { "lema", new[] { "Tus plugins, en el Discord que quieras.", "Your plugins, in the Discord you want." } },
            { "idioma", new[] { "English", "Español" } },
            { "normal", new[] { "Discord normal", "Regular Discord" } },
            { "version", new[] { "Versión {0}", "Version {0}" } },
            { "abierto", new[] { " · abierto ahora", " · open now" } },
            { "no-instalado", new[] { "No está instalado", "Not installed" } },
            { "texto-normal", new[] { "El Discord de siempre, con todos los plugins de Mochicord.", "The Discord you know, with every Mochicord plugin." } },
            { "texto-phoenix", new[] { "El Discord nuevo, con los plugins que ya funcionan en él.", "The new Discord, with the plugins that already work in it." } },
            { "abrir", new[] { "Abrir", "Open" } },
            { "cambiar", new[] { "Cambiar a este", "Switch to this one" } },
            { "reiniciar", new[] { "Reiniciar con Mochicord", "Restart with Mochicord" } },
            { "info", new[] { "Al cambiar, Discord se cierra y se abre el otro. Tus plugins y sus ajustes pasan solos.", "When you switch, Discord closes and the other one opens. Your plugins and their settings move by themselves." } },
            { "trabajando", new[] { "Llevando tus plugins… tarda unos segundos.", "Carrying your plugins… this takes a few seconds." } },
            { "minimizar", new[] { "Minimizar", "Minimize" } },
            { "cerrar", new[] { "Cerrar", "Close" } },
            { "listo", new[] { "¡Listo! Discord se está abriendo con tus plugins. Esta ventana se cierra sola.", "Done! Discord is opening with your plugins. This window closes by itself." } },
            { "sin-copiar", new[] { "Discord se está abriendo, pero no pude copiar los plugins de un lado al otro. Los de cada Discord siguen como estaban.", "Discord is opening, but the plugins could not be copied across. Each Discord keeps the ones it had." } },
            { "sin-phoenix", new[] { "No encontré Phoenix. Actívalo desde los ajustes de Discord y vuelve a intentarlo.", "Phoenix was not found. Turn it on in Discord's settings and try again." } },
            { "sin-normal", new[] { "No encontré el Discord normal. Vuelve a él desde los ajustes de Phoenix, o instálalo desde discord.com.", "Regular Discord was not found. Switch back from Phoenix's settings, or install it from discord.com." } },
            { "incompleto", new[] { "A este Mochicord.exe le faltan archivos. Descárgalo de nuevo.", "This Mochicord.exe is missing files. Download it again." } },
            { "no-quita", new[] { "No se pudo quitar Mochicord de Discord Phoenix. Cierra Discord y vuelve a intentarlo.", "Mochicord could not be removed from Discord Phoenix. Close Discord and try again." } },
            { "no-cierra", new[] { "Discord no se cerró. Ciérralo desde el ícono junto al reloj y vuelve a intentarlo.", "Discord did not close. Quit it from the icon next to the clock and try again." } },
            { "no-actualiza", new[] { "No se pudo actualizar. Revisa tu internet y vuelve a intentarlo.", "The update could not be installed. Check your internet and try again." } },
            { "no-abre", new[] { "Discord no se abrió con Mochicord. Prueba \"Reparar\" o \"Abrir sin Mochicord\".", "Discord did not open with Mochicord. Try \"Repair\" or \"Open without Mochicord\"." } },
            { "falta-original", new[] { "Falta un archivo original de Discord, así que no quité nada. Reinstala Discord desde discord.com.", "An original Discord file is missing, so nothing was removed. Reinstall Discord from discord.com." } },
            { "sin-discord", new[] { "No encontré Discord en esta PC. Instálalo desde discord.com y vuelve a intentarlo.", "Discord was not found on this PC. Install it from discord.com and try again." } },
            { "arm", new[] { "Mochicord para Phoenix necesita un procesador Intel o AMD. En esta PC puedes usar el Discord normal.", "Mochicord for Phoenix needs an Intel or AMD processor. On this PC you can use regular Discord." } },
            { "antivirus", new[] { "Tu antivirus bloqueó una parte de Mochicord. Mira su historial y, si la restauras, pulsa Reparar.", "Your antivirus blocked a part of Mochicord. Check its history and, if you restore it, press Repair." } },
            { "reparar", new[] { "Reparar", "Repair" } },
            { "reparar-ayuda", new[] { "Si algo falla: cierra Discord, vuelve a poner los archivos de Mochicord y lo abre. Tus plugins se conservan.", "If something fails: closes Discord, puts the Mochicord files back and opens it. Your plugins are kept." } },
            { "reparando", new[] { "Reparando Mochicord… tarda unos segundos.", "Repairing Mochicord… this takes a few seconds." } },
            { "reparado", new[] { "¡Reparado! Discord se está abriendo con tus plugins.", "Repaired! Discord is opening with your plugins." } },
            { "error", new[] { "Algo falló: {0}", "Something went wrong: {0}" } },
            { "sin-mods", new[] { "Abrir sin Mochicord", "Open without Mochicord" } },
            { "novedad", new[] { "Actualizar a la versión {0}", "Update to version {0}" } },
            { "actualizando", new[] { "Descargando la versión nueva. Discord se cierra y se abre solo.", "Downloading the new version. Discord closes and opens again on its own." } },
            { "autor", new[] { "Mochicord {0}, creado por {1}", "Mochicord {0}, made by {1}" } },
            { "desinstalar", new[] { "Desinstalar", "Uninstall" } },
            { "cancelar", new[] { "Cancelar", "Cancel" } },
            { "quitando", new[] { "Dejando Discord como estaba…", "Putting Discord back the way it was…" } },
            { "quitar-titulo", new[] { "¿Desinstalar Mochicord?", "Uninstall Mochicord?" } },
            { "quitar-texto", new[] { "Discord se cerrará y quedará como estaba antes de Mochicord.", "Discord will close and go back to how it was before Mochicord." } },
            { "quitar-opcion", new[] { "Borrar también los ajustes de mis plugins", "Also delete my plugin settings" } },
            { "quitado", new[] { "Mochicord se desinstaló y Discord quedó como antes.", "Mochicord was uninstalled and Discord is back to how it was." } },
            { "instalar", new[] { "Instalar", "Install" } },
            { "actualizar", new[] { "Actualizar", "Update" } },
            { "instalando", new[] { "Instalando…", "Installing…" } },
            { "instalar-titulo", new[] { "Instala Mochicord", "Install Mochicord" } },
            { "actualizar-titulo", new[] { "Actualiza Mochicord", "Update Mochicord" } },
            { "instalar-texto", new[] { "Pasa de un Discord al otro sin perder tus plugins. Ábrelo solo cuando quieras cambiar.", "Move from one Discord to the other and keep your plugins. Open it only when you want to switch." } },
            { "instalar-opcion", new[] { "Poner un acceso directo en el escritorio", "Put a shortcut on the desktop" } },
            { "instalado", new[] { "¡Mochicord está instalado! Elige el Discord que quieres usar.", "Mochicord is installed! Choose the Discord you want to use." } },
        };

        public static string De(string clave) { return Todos[clave][Es ? 0 : 1]; }
        public static bool Existe(string clave) { return Todos.ContainsKey(clave); }
    }

    /// <summary>Lo que la ventana le ofrece a la persona.</summary>
    enum Modo { Cambiar, Instalar, Desinstalar, Terminado }

    class Ventana
    {
        public readonly Window W;
        public bool Instalado; // recién instalado: hay que abrir la copia de verdad al cerrar esta
        Modo modo;
        string mensaje = "info", detalle;
        bool ocupado, mueve;
        string nueva;
        /// <summary>Las pruebas lo cambian para no usar internet.</summary>
        public static Func<string> Buscar = Novedad.Buscar;

        T Pieza<T>(string nombre) where T : class { return (T)W.FindName(nombre); }

        public Ventana(Modo inicio = Modo.Cambiar, string saludo = "info")
        {
            modo = inicio;
            mensaje = saludo;
            var ensamblado = Assembly.GetExecutingAssembly();
            using (var s = ensamblado.GetManifestResourceStream("ventana.xaml")) W = (Window)XamlReader.Load(s);
            W.Icon = Imagen(ensamblado, "icono.png");
            Pieza<Image>("Icono").Source = Imagen(ensamblado, "slime.png");
            Pieza<Border>("Barra").MouseLeftButtonDown += delegate { W.DragMove(); };
            Pieza<Button>("Minimizar").Click += delegate { W.WindowState = WindowState.Minimized; };
            Pieza<Button>("Cerrar").Click += delegate { W.Close(); };
            Pieza<Button>("PlanetaNormal").Click += delegate { Abrir(Lado.Normal, true); };
            Pieza<Button>("PlanetaPhoenix").Click += delegate { Abrir(Lado.Phoenix, true); };
            Pieza<Image>("Parpadeo").Source = Imagen(ensamblado, "slime-parpadeo.png");
            Ajustar(Area());
            Decorar();
            PrepararFondo();
            W.StateChanged += delegate { Animo(); };
            Pieza<Button>("AbrirNormal").Click += delegate { Abrir(Lado.Normal, true); };
            Pieza<Button>("AbrirPhoenix").Click += delegate { Abrir(Lado.Phoenix, true); };
            Pieza<Button>("SinMods").Click += delegate { Abrir(Discords.Elegido(), false); };
            Pieza<Button>("Reparar").Click += delegate { Reparar(); };
            Pieza<Button>("Idioma").Click += delegate { Textos.Es = !Textos.Es; Pintar(); };
            Pieza<Button>("Novedad").Click += delegate { PonerNueva(); };
            W.Loaded += async delegate
            {
                nueva = await Task.Run(() => Buscar());
                if (nueva != null) Pintar();
            };
            Pieza<Button>("Quitar").Click += delegate { Pasar(Modo.Desinstalar); };
            Pieza<Button>("PanelNo").Click += delegate { if (abiertoParaQuitar) W.Close(); else Pasar(Modo.Cambiar); };
            Pieza<Button>("PanelSi").Click += delegate { Aceptar(); };
            abiertoParaQuitar = inicio == Modo.Desinstalar;
            Pieza<CheckBox>("PanelOpcion").IsChecked = inicio == Modo.Instalar;
            W.Activated += delegate { Animo(); if (!ocupado) Actualizar(); };
            var reloj = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
            reloj.Tick += delegate { Animo(); if (!ocupado && W.IsActive) Actualizar(); };
            reloj.Start();
            visto = Vista.Mirar();
            Pintar();
        }

        readonly bool abiertoParaQuitar;

        void Abrir(Lado lado, bool conMochicord)
        {
            if (modo != Modo.Cambiar) return;
            Hacer(() => { string aviso = Discords.Abrir(lado, conMochicord); ultimo = lado; return aviso; }, "listo", "trabajando", () =>
            {
                // Ya no hace falta: se cierra sola, salvo que haya un aviso que leer.
                var cierre = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
                cierre.Tick += delegate { cierre.Stop(); if (!ocupado && mensaje == "listo" && modo == Modo.Cambiar) W.Close(); };
                cierre.Start();
            });
        }

        void PonerNueva()
        {
            if (modo != Modo.Cambiar) return;
            Hacer(() =>
            {
                if (Novedad.Actualizar(Discords.Abierto() ?? Discords.Elegido()) != 0) throw new Aviso("no-actualiza");
                return null;
            }, "instalado", "actualizando", () => { Instalado = true; W.Close(); });
        }

        void Reparar()
        {
            if (modo != Modo.Cambiar) return;
            Hacer(() => { if (Instalacion.EsEsta) Instalacion.Registrar(); return Discords.Reparar(); }, "reparado", "reparando", delegate { });
        }

        /// <summary>El espacio libre de la pantalla. Las pruebas lo cambian.</summary>
        public static Func<Size> Area = () => SystemParameters.WorkArea.Size;

        /// <summary>En pantallas chicas, o con el texto de Windows agrandado, la ventana entera se encoge para caber.</summary>
        void Ajustar(Size area)
        {
            double escala = Math.Min(1, Math.Min((area.Width - 16) / W.Width, (area.Height - 16) / W.Height));
            if (escala >= 1 || escala <= 0) return;
            ((FrameworkElement)W.Content).LayoutTransform = new ScaleTransform(escala, escala);
            W.Width *= escala;
            W.Height *= escala;
        }

        void Pasar(Modo nuevo)
        {
            if (ocupado) return;
            modo = nuevo;
            mensaje = "info";
            Pieza<CheckBox>("PanelOpcion").IsChecked = nuevo == Modo.Instalar;
            Pintar();
            if (nuevo == Modo.Desinstalar) Pieza<Button>("PanelNo").Focus();
        }

        void Aceptar()
        {
            bool opcion = Pieza<CheckBox>("PanelOpcion").IsChecked == true;
            if (modo == Modo.Instalar)
                Hacer(() => { Instalacion.Instalar(opcion); return null; }, "instalado", "instalando", () => { Instalado = true; W.Close(); });
            else if (modo == Modo.Desinstalar)
                Hacer(() => { Instalacion.Desinstalar(opcion); return null; }, "quitado", "quitando", () => { modo = Modo.Terminado; Pintar(); });
            else W.Close();
        }

        public bool Desinstalado { get { return modo == Modo.Terminado; } }

        static BitmapImage Imagen(Assembly ensamblado, string nombre)
        {
            using (var s = ensamblado.GetManifestResourceStream(nombre))
            {
                var imagen = new BitmapImage();
                imagen.BeginInit(); imagen.CacheOption = BitmapCacheOption.OnLoad; imagen.StreamSource = s; imagen.EndInit();
                return imagen;
            }
        }

        // --- Dibujo y movimiento ---

        Lado? ultimo;
        string lugar;
        static readonly bool Animar = SystemParameters.ClientAreaAnimation;

        static Shape Estrella(double x, double y, double r, string color)
        {
            string d = string.Format(CultureInfo.InvariantCulture, "M {0},{1} Q {2},{3} {4},{3} Q {2},{3} {0},{5} Q {2},{3} {6},{3} Q {2},{3} {0},{1} Z",
                x, y - r, x, y, x + r, y + r, x - r);
            return new System.Windows.Shapes.Path { Data = Geometry.Parse(d), Fill = Pincel(color) };
        }

        static Brush Pincel(string color) { return new SolidColorBrush((Color)ColorConverter.ConvertFromString(color)); }

        void Decorar()
        {
            var azar = new Random(7);
            var cielo = Pieza<Canvas>("Cielo");
            for (int i = 0; i < 90; i++)
            {
                double x = azar.NextDouble() * 860, y = azar.NextDouble() * 640, r = 0.6 + azar.NextDouble() * 1.1;
                var punto = new Ellipse { Width = r * 2, Height = r * 2, Fill = Pincel("#E9DDFF"), Opacity = 0.25 + azar.NextDouble() * 0.5 };
                Canvas.SetLeft(punto, x); Canvas.SetTop(punto, y);
                cielo.Children.Add(punto);
            }
            foreach (var p in new[] { new[] { 430.0, 300, 9 }, new[] { 402.0, 356, 5 }, new[] { 466.0, 246, 5 }, new[] { 52.0, 150, 6 }, new[] { 806.0, 132, 7 }, new[] { 38.0, 470, 5 }, new[] { 822.0, 500, 6 }, new[] { 432.0, 470, 5 } })
                cielo.Children.Add(Estrella(p[0], p[1], p[2], "#D9C6FF"));
            // Los plugins que carga el slime mientras viaja.
            var plugins = Pieza<Canvas>("Plugins");
            string[] colores = { "#FFC98F", "#9FB0FF", "#FF9DB5", "#CDB5FF", "#FFE3A8" };
            for (int i = 0; i < 10; i++)
            {
                double a = i * Math.PI / 5;
                plugins.Children.Add(Estrella(56 + Math.Cos(a) * 82, 56 + Math.Sin(a) * 74, i % 2 == 0 ? 9 : 6, colores[i % 5]));
            }
        }

        static DoubleAnimation Siempre(double de, double a, double segundos, bool volver)
        {
            var animacion = new DoubleAnimation(de, a, TimeSpan.FromSeconds(segundos)) { RepeatBehavior = RepeatBehavior.Forever, AutoReverse = volver };
            if (volver) animacion.EasingFunction = new SineEase { EasingMode = EasingMode.EaseInOut };
            return animacion;
        }

        // Movimiento suave de fondo. Se pausa donde va, sin saltos, si la ventana está minimizada o hay un juego a pantalla completa.
        readonly List<AnimationClock> ambiente = new List<AnimationClock>();
        bool vivo = true;

        void Fondo(IAnimatable pieza, DependencyProperty que, AnimationTimeline animacion)
        {
            Timeline.SetDesiredFrameRate(animacion, 24);
            // Sin tarjeta gráfica todo lo dibuja el procesador: ahí solo se anima el viaje.
            if (!Animar || RenderCapability.Tier >> 16 == 0) return;
            var marcha = animacion.CreateClock();
            pieza.ApplyAnimationClock(que, marcha);
            ambiente.Add(marcha);
        }

        /// <summary>Valores en el tiempo: segundo, valor, segundo, valor…</summary>
        static DoubleAnimationUsingKeyFrames Pasos(params double[] p)
        {
            var animacion = new DoubleAnimationUsingKeyFrames { Duration = TimeSpan.FromSeconds(p[p.Length - 2]) };
            for (int i = 0; i < p.Length; i += 2)
                animacion.KeyFrames.Add(new EasingDoubleKeyFrame(p[i + 1], KeyTime.FromTimeSpan(TimeSpan.FromSeconds(p[i])), new SineEase { EasingMode = EasingMode.EaseInOut }));
            return animacion;
        }

        static AnimationTimeline Repetir(DoubleAnimationUsingKeyFrames animacion) { animacion.RepeatBehavior = RepeatBehavior.Forever; return animacion; }

        void PrepararFondo()
        {
            // El slime respira, se balancea y parpadea.
            Fondo(Pieza<ScaleTransform>("SlimeBlando"), ScaleTransform.ScaleXProperty, Siempre(0.97, 1.05, 0.9, true));
            Fondo(Pieza<ScaleTransform>("SlimeBlando"), ScaleTransform.ScaleYProperty, Siempre(1.04, 0.93, 0.9, true));
            Fondo(Pieza<Image>("Parpadeo"), UIElement.OpacityProperty, Repetir(Pasos(0, 0, 3.4, 0, 3.46, 1, 3.56, 1, 3.62, 0, 5.2, 0, 5.26, 1, 5.34, 1, 5.4, 0, 6.5, 0)));
            // Planeta normal: el anillo se mece y las nubes pasan.
            Fondo(Pieza<RotateTransform>("Anillo1"), RotateTransform.AngleProperty, Siempre(-2.5, 2.5, 3.2, true));
            Fondo(Pieza<RotateTransform>("Anillo2"), RotateTransform.AngleProperty, Siempre(-2.5, 2.5, 3.2, true));
            Fondo(Pieza<TranslateTransform>("Nubes"), TranslateTransform.XProperty, Siempre(-9, 9, 5, true));
            // Phoenix: las plumas aletean y las llamas bailan.
            Fondo(Pieza<RotateTransform>("Plumas1"), RotateTransform.AngleProperty, Siempre(-7, 5, 1.1, true));
            Fondo(Pieza<RotateTransform>("Plumas2"), RotateTransform.AngleProperty, Siempre(6, -6, 1.3, true));
            Fondo(Pieza<ScaleTransform>("LlamaAlto"), ScaleTransform.ScaleYProperty, Siempre(0.95, 1.07, 0.8, true));
            Fondo(Pieza<SkewTransform>("LlamaVaiven"), SkewTransform.AngleXProperty, Siempre(-4, 4, 1.4, true));
            // Cielo: las estrellas grandes titilan y a veces cae una fugaz.
            int n = 0;
            foreach (UIElement estrella in Pieza<Canvas>("Cielo").Children)
                if (estrella is System.Windows.Shapes.Path) Fondo(estrella, UIElement.OpacityProperty, Siempre(1, 0.25, 0.9 + n++ % 4 * 0.35, true));
            Fondo(Pieza<UIElement>("Fugaz"), UIElement.OpacityProperty, Repetir(Pasos(0, 0, 4, 0, 4.15, 0.9, 4.6, 0.7, 4.9, 0, 9, 0)));
            Fondo(Pieza<TranslateTransform>("FugazLugar"), TranslateTransform.XProperty, Repetir(Pasos(0, 480, 4, 480, 4.9, 250, 9, 250)));
            Fondo(Pieza<TranslateTransform>("FugazLugar"), TranslateTransform.YProperty, Repetir(Pasos(0, 60, 4, 60, 4.9, 137, 9, 137)));
        }

        void Animo()
        {
            bool si = W.WindowState != WindowState.Minimized && (ocupado || !Pantalla.HayJuego());
            if (si == vivo) return;
            vivo = si;
            foreach (var marcha in ambiente) if (si) marcha.Controller.Resume(); else marcha.Controller.Pause();
        }

        void Mover(string pieza, DependencyProperty que, AnimationTimeline animacion)
        {
            if (animacion != null) Timeline.SetDesiredFrameRate(animacion, 60);
            ((IAnimatable)W.FindName(pieza)).BeginAnimation(que, animacion);
        }

        /// <summary>Un planeta, o "viaje": en medio del camino mientras Discord se cierra y se abre.</summary>
        void LlevarSlime(string destino)
        {
            if (lugar == destino) return;
            bool viaje = destino == "viaje", quieto = lugar == null || !Animar;
            double x = viaje ? 430 : destino == "Normal" ? 230 : 630, y = viaje ? 176 : 206, giro = viaje ? 0 : destino == "Normal" ? -5 : 5;
            double lado = Math.Sign(x - Pieza<TranslateTransform>("SlimeLugar").X); // hacia dónde va
            if (lado == 0) lado = 1;
            lugar = destino;
            if (quieto)
            {
                Mover("SlimeLugar", TranslateTransform.XProperty, Pasos(0, x));
                Mover("SlimeLugar", TranslateTransform.YProperty, Pasos(0, y));
                Mover("SlimeGiro", RotateTransform.AngleProperty, Pasos(0, giro));
                Pieza<Canvas>("Plugins").Opacity = viaje ? 1 : 0;
                return;
            }
            if (viaje)
            {
                // Se agacha, salta estirándose y se queda flotando como gelatina.
                Mover("SlimeSalto", ScaleTransform.ScaleYProperty, Pasos(0.2, 0.62, 0.42, 1.32, 0.75, 1.1, 0.95, 0.84, 1.15, 1.08, 1.35, 1));
                Mover("SlimeSalto", ScaleTransform.ScaleXProperty, Pasos(0.2, 1.3, 0.42, 0.8, 0.75, 0.94, 0.95, 1.14, 1.15, 0.95, 1.35, 1));
                Mover("SlimeLugar", TranslateTransform.XProperty, Pasos(0.22, 430 - lado * 200, 1, x));
                Mover("SlimeLugar", TranslateTransform.YProperty, Pasos(0.22, 210, 0.68, y - 26, 1, y));
                Mover("SlimeVaiven", SkewTransform.AngleXProperty, Pasos(0.2, lado * 5, 0.5, lado * 17, 0.95, -lado * 13, 1.2, lado * 7, 1.45, 0));
                var baile = Siempre(-9, 9, 0.75, true);
                baile.BeginTime = TimeSpan.FromSeconds(0.2);
                Mover("SlimeGiro", RotateTransform.AngleProperty, baile);
                Mover("SlimeFlota", TranslateTransform.YProperty, Siempre(5, -9, 0.55, true));
                Mover("Camino", Shape.StrokeDashOffsetProperty, Siempre(0, -8.2, 1.2, false));
            }
            else
            {
                // Toma impulso, cae estirado, se aplasta al tocar el planeta y rebota hasta calmarse.
                Mover("SlimeLugar", TranslateTransform.XProperty, Pasos(0.12, 430 - lado * 8, 0.72, x));
                Mover("SlimeLugar", TranslateTransform.YProperty, Pasos(0.3, 140, 0.72, y, 0.86, y, 1.02, y - 24, 1.18, y, 1.28, y - 8, 1.38, y));
                Mover("SlimeSalto", ScaleTransform.ScaleYProperty, Pasos(0.12, 0.85, 0.5, 1.28, 0.7, 1.3, 0.8, 0.55, 1.0, 1.16, 1.18, 0.78, 1.34, 1.08, 1.5, 0.95, 1.65, 1));
                Mover("SlimeSalto", ScaleTransform.ScaleXProperty, Pasos(0.12, 1.12, 0.5, 0.82, 0.7, 0.8, 0.8, 1.4, 1.0, 0.9, 1.18, 1.18, 1.34, 0.95, 1.5, 1.04, 1.65, 1));
                Mover("SlimeVaiven", SkewTransform.AngleXProperty, Pasos(0.45, lado * 16, 0.8, -lado * 14, 1.05, lado * 9, 1.3, -lado * 5, 1.6, 0));
                Mover("SlimeGiro", RotateTransform.AngleProperty, Pasos(0.72, giro));
                Mover("SlimeFlota", TranslateTransform.YProperty, Pasos(0.2, 0));
                Mover("Camino", Shape.StrokeDashOffsetProperty, null);
            }
            // Los plugins salen del slime, giran a su alrededor y vuelven a entrar.
            Pieza<Canvas>("Plugins").BeginAnimation(UIElement.OpacityProperty, viaje ? Pasos(0.3, 0, 0.7, 1) : Pasos(0.35, 0));
            Mover("PluginsTamano", ScaleTransform.ScaleXProperty, viaje ? Pasos(0, 0.2, 0.3, 0.2, 0.85, 1.15, 1.1, 1) : Pasos(0.35, 0.2));
            Mover("PluginsTamano", ScaleTransform.ScaleYProperty, viaje ? Pasos(0, 0.2, 0.3, 0.2, 0.85, 1.15, 1.1, 1) : Pasos(0.35, 0.2));
            Mover("PluginsGiro", RotateTransform.AngleProperty, viaje ? Siempre(0, 360, 5, false) : null);
        }

        /// <summary>Hace el trabajo sin congelar la ventana y muestra cómo salió.</summary>
        async void Hacer(Func<string> trabajo, string alTerminar, string mientras, Action siSaleBien)
        {
            if (ocupado) return;
            bool viaja = mientras == "trabajando" || mientras == "reparando", bien = false;
            ocupado = true; mueve = viaja; mensaje = mientras; detalle = null;
            Prioridad(ProcessPriorityClass.AboveNormal); // abrir Discord carga la PC; así el viaje no se traba
            Animo();
            Pintar();
            var minimo = Task.Delay(viaja && Animar ? 1900 : 0); // que el viaje se alcance a ver
            try
            {
                var tarea = new TaskCompletionSource<string>();
                var hilo = new Thread(() => { try { tarea.SetResult(trabajo()); } catch (Exception e) { tarea.SetException(e); } });
                hilo.SetApartmentState(ApartmentState.STA); // los accesos directos lo necesitan
                hilo.IsBackground = false; // si se cierra la ventana, lo empezado termina bien
                hilo.Start();
                mensaje = await tarea.Task ?? alTerminar;
                bien = true;
            }
            catch (Aviso e) { mensaje = e.Message; }
            catch (Exception e) { mensaje = "error"; detalle = e.Message; }
            await minimo;
            visto = await Task.Run(() => Vista.Mirar());
            ocupado = false;
            Prioridad(ProcessPriorityClass.Normal);
            Pintar();
            if (bien) siSaleBien();
        }

        static void Prioridad(ProcessPriorityClass clase)
        {
            try { using (var yo = Process.GetCurrentProcess()) yo.PriorityClass = clase; } catch (Exception) { }
        }

        /// <summary>Lo que se sabe de Discord. Mirarlo toma tiempo, así que se hace fuera del hilo que dibuja.</summary>
        class Vista
        {
            public Lado? Abierto;
            public Lado Elegido;
            public string Normal, Phoenix;

            public static Vista Mirar()
            {
                return new Vista { Abierto = Discords.Abierto(), Elegido = Discords.Elegido(), Normal = Discords.VersionDe(Lado.Normal), Phoenix = Discords.VersionDe(Lado.Phoenix) };
            }
        }

        Vista visto;
        bool mirando;

        async void Actualizar()
        {
            if (mirando) return;
            mirando = true;
            try
            {
                var nuevo = await Task.Run(() => Vista.Mirar());
                if (!ocupado) { visto = nuevo; Pintar(); }
            }
            catch (Exception) { }
            finally { mirando = false; }
        }

        /// <summary>El panel de instalar y desinstalar ocupa el lugar de los botones de los dos Discord.</summary>
        void PintarPanel()
        {
            bool cambiar = modo == Modo.Cambiar, terminado = modo == Modo.Terminado;
            Pieza<Canvas>("Panel").Visibility = cambiar ? Visibility.Collapsed : Visibility.Visible;
            Pieza<Canvas>("Botones").Visibility = cambiar ? Visibility.Visible : Visibility.Collapsed;
            if (cambiar) return;
            string accion = modo == Modo.Desinstalar ? "quitar" : Instalacion.YaEsta ? "actualizar" : "instalar";
            Pieza<TextBlock>("PanelTitulo").Text = terminado ? "" : Textos.De(accion + "-titulo");
            // Mientras trabaja, o si algo falló, el texto del panel cuenta qué pasa.
            bool contar = terminado || mensaje != "info";
            Pieza<TextBlock>("PanelTexto").Text = contar ? string.Format(Textos.De(mensaje), detalle) : Textos.De(modo == Modo.Desinstalar ? "quitar-texto" : "instalar-texto");
            var opcion = Pieza<CheckBox>("PanelOpcion");
            opcion.Content = Textos.De(modo == Modo.Desinstalar ? "quitar-opcion" : "instalar-opcion");
            opcion.IsEnabled = !ocupado;
            opcion.Visibility = terminado ? Visibility.Collapsed : Visibility.Visible;
            Pieza<Button>("PanelSi").Content = Textos.De(terminado ? "cerrar" : modo == Modo.Desinstalar ? "desinstalar" : accion);
            Pieza<Button>("PanelNo").Content = Textos.De("cancelar");
            Pieza<Button>("PanelNo").Visibility = modo == Modo.Desinstalar ? Visibility.Visible : Visibility.Collapsed;
        }

        void Pintar()
        {
            Pieza<TextBlock>("Lema").Text = Textos.De("lema");
            Pieza<Button>("Idioma").Content = Textos.De("idioma");
            Pieza<TextBlock>("TituloNormal").Text = Textos.De("normal");
            Pieza<Button>("PlanetaNormal").ToolTip = Textos.De("texto-normal");
            Pieza<Button>("PlanetaPhoenix").ToolTip = Textos.De("texto-phoenix");
            foreach (string b in new[] { "Minimizar", "Cerrar" })
            {
                Pieza<Button>(b).ToolTip = Textos.De(b.ToLowerInvariant());
                System.Windows.Automation.AutomationProperties.SetName(Pieza<Button>(b), Textos.De(b.ToLowerInvariant()));
            }
            Pieza<Button>("Novedad").Content = string.Format(Textos.De("novedad"), nueva);
            Pieza<Button>("Novedad").Visibility = nueva == null ? Visibility.Collapsed : Visibility.Visible;
            Pieza<TextBlock>("Autor").Text = string.Format(Textos.De("autor"), Instalacion.Version, Instalacion.Autor);
            foreach (string b in new[] { "Novedad", "SinMods", "Reparar", "Quitar", "PanelSi", "PanelNo" }) Pieza<Button>(b).IsEnabled = !ocupado;
            Pieza<Button>("SinMods").Content = Textos.De("sin-mods");
            Pieza<Button>("Reparar").Content = Textos.De("reparar");
            Pieza<Button>("Reparar").ToolTip = Textos.De("reparar-ayuda");
            Pieza<Button>("Quitar").Content = Textos.De("desinstalar");
            PintarPanel();
            var estado = Pieza<TextBlock>("Estado");
            string texto = string.Format(Textos.De(mensaje), detalle);
            if (estado.Text != texto)
            {
                estado.Text = texto;
                if (Animar) estado.BeginAnimation(UIElement.OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromSeconds(0.35)));
            }

            Lado? abierto = visto.Abierto;
            foreach (Lado lado in new[] { Lado.Normal, Lado.Phoenix })
            {
                string version = lado == Lado.Normal ? visto.Normal : visto.Phoenix;
                Pieza<TextBlock>("Version" + lado).Text = version == null ? Textos.De("no-instalado") : string.Format(Textos.De("version"), version) + (abierto == lado ? Textos.De("abierto") : "");
                var boton = Pieza<Button>("Abrir" + lado);
                boton.Content = Textos.De(abierto == null ? "abrir" : abierto == lado ? "reiniciar" : "cambiar");
                boton.IsEnabled = !ocupado && version != null && modo == Modo.Cambiar;
                Pieza<Button>("Planeta" + lado).IsEnabled = boton.IsEnabled;
                Pieza<Button>("Planeta" + lado).Opacity = version == null && modo == Modo.Cambiar ? 0.45 : 1;
            }
            LlevarSlime(ocupado && mueve ? "viaje" : (abierto ?? ultimo ?? visto.Elegido).ToString());
        }
    }

    static class Pantalla
    {
        [StructLayout(LayoutKind.Sequential)] struct Rect { public int L, T, R, B; }
        [StructLayout(LayoutKind.Sequential)] struct Monitor { public int Tamano; public Rect Todo, Trabajo; public int Marcas; }
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr ventana, out Rect rect);
        [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr ventana, int que);
        [DllImport("user32.dll")] static extern IntPtr MonitorFromWindow(IntPtr ventana, int modo);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr monitor, ref Monitor datos);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr ventana, System.Text.StringBuilder nombre, int largo);

        /// <summary>Lo que está en uso ocupa toda la pantalla y no tiene barra de título (y no es el escritorio).</summary>
        public static bool HayJuego()
        {
            IntPtr v = GetForegroundWindow();
            Rect r;
            var m = new Monitor { Tamano = Marshal.SizeOf(typeof(Monitor)) };
            if (v == IntPtr.Zero || !GetWindowRect(v, out r) || !GetMonitorInfo(MonitorFromWindow(v, 2), ref m)) return false;
            if ((GetWindowLong(v, -16) & 0x00C00000) == 0x00C00000) return false;
            if (r.L > m.Todo.L || r.T > m.Todo.T || r.R < m.Todo.R || r.B < m.Todo.B) return false;
            var clase = new System.Text.StringBuilder(64);
            GetClassName(v, clase, 64);
            return clase.ToString() != "Progman" && clase.ToString() != "WorkerW";
        }
    }

    static class Programa
    {
        [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr FindWindow(string clase, string titulo);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr ventana);
        [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr ventana, int como);

        /// <summary>Para instalar o quitar desde un comando: 0 si salió bien. El error queda en %TEMP%\mochicord-error.txt.</summary>
        static int SinVentana(string[] opciones)
        {
            Func<string, bool> pide = o => Array.IndexOf(opciones, o) >= 0;
            try
            {
                if (pide("--actualizar")) return Novedad.Actualizar(pide("--phoenix") ? Lado.Phoenix : Lado.Normal);
                if (pide("--instalar")) Instalacion.Instalar(Instalacion.TieneEscritorio);
                if (pide("--normal")) Discords.Abrir(Lado.Normal, true);
                if (pide("--phoenix")) Discords.Abrir(Lado.Phoenix, true);
                if (pide("--reparar")) Discords.Reparar();
                if (pide("--desinstalar")) { Instalacion.Desinstalar(false); Instalacion.Despedirse(); }
                return 0;
            }
            catch (Exception e)
            {
                File.WriteAllText(Path.Combine(Path.GetTempPath(), "mochicord-error.txt"), e.ToString());
                return 1;
            }
        }

        [STAThread]
        static void Main(string[] opciones)
        {
            if (Array.IndexOf(opciones, "--silencio") >= 0) { Environment.ExitCode = SinVentana(opciones); return; }
            bool quitar = Array.IndexOf(opciones, "--desinstalar") >= 0, recien = Array.IndexOf(opciones, "--recien") >= 0;
            using (var unico = new Mutex(false, "Mochicord-programa"))
            {
                bool primero;
                // Recién instalado: el instalador se está cerrando.
                try { primero = unico.WaitOne(recien ? 8000 : 0); } catch (AbandonedMutexException) { primero = true; }
                if (!primero)
                {
                    IntPtr abierta = FindWindow(null, "Mochicord");
                    if (abierta != IntPtr.Zero) { ShowWindow(abierta, 9); SetForegroundWindow(abierta); }
                    return;
                }
                bool instalada = Instalacion.EsEsta;
                if (instalada) Instalacion.Limpiar();
                var ventana = new Ventana(quitar ? Modo.Desinstalar : instalada ? Modo.Cambiar : Modo.Instalar, recien ? "instalado" : "info");
                new Application().Run(ventana.W);
                unico.ReleaseMutex();
                if (ventana.Instalado) Process.Start(new ProcessStartInfo(Instalacion.Programa, "--recien") { UseShellExecute = false, WorkingDirectory = Rutas.Datos });
                if (ventana.Desinstalado) Instalacion.Despedirse();
            }
        }
    }
}
