"""Builds the city pages from the home page.

Each city page is a full copy of index.html with only the city parts changed:
Google title and description, the headline, the line under it (with nearby towns),
and links to shared files. Run it after any home page change so the city pages match:
    python3 _tools/make_city_pages.py
Folders starting with _ are not published by GitHub Pages.
"""
import json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = open(os.path.join(ROOT, 'index.html'), encoding='utf-8').read()

CITIES = {
 'baltimore': dict(name='Baltimore', st='MD', state='Maryland', place='Baltimore',
   towns='Baltimore City, Baltimore County, Towson, Dundalk, Catonsville, Essex, Glen Burnie and Columbia',
   aka='Baltimore Diabetic Exchange'),
 'cumberland-md': dict(name='Cumberland', st='MD', state='Maryland', place='Cumberland',
   towns='Cumberland, Frostburg, LaVale, Cresaptown and the rest of Allegany County'),
 'frederick-md': dict(name='Frederick', st='MD', state='Maryland', place='Frederick',
   towns='Frederick, Urbana, Walkersville, Middletown, Brunswick, Thurmont and the rest of Frederick County'),
 'washington-dc': dict(name='Washington', st='DC', state='District of Columbia', place='Washington, DC',
   towns='Capitol Hill, Columbia Heights, Georgetown, Anacostia and nearby Silver Spring, Bethesda, Hyattsville and Arlington'),
 'decatur-il': dict(name='Decatur', st='IL', state='Illinois', place='Decatur',
   towns='Decatur, Forsyth, Mount Zion, Argenta, Maroa and the rest of Macon County',
   phone='217-694-6196'),
}

def swap(h, old, new, count=1):
    n = h.count(old)
    assert n == count, f'expected {count} of {old[:60]!r}, found {n}'
    return h.replace(old, new)

HOME_DESC = 'Turn unused, unexpired diabetic supplies into cash. We buy Dexcom G7, Omnipod 5, test strips and more. Independent buyback company.'
HOME_LEAD = '<p>We buy unopened, unexpired Dexcom G7, Omnipod 5, test strips and more. Fair offers, free shipping, fast payment.</p>'

for slug, c in CITIES.items():
    label = f"{c['name']}, {c['st']}"
    url = f'https://sellmydexcom.com/{slug}/'
    title = f'Sell Dexcom and Diabetic Supplies in {label} | Sell My Dexcom'
    desc = (f'Sell unused, unexpired diabetic supplies in {label} for cash. We buy Dexcom G7, '
            'Omnipod 5, FreeStyle Libre and test strips. Free shipping, fast payment.')
    ld = {"@context": "https://schema.org", "@type": "Service",
          "name": f"Sell diabetic supplies in {label}", "serviceType": "Diabetic supply buyback", "url": url,
          "provider": {"@type": "Organization", "name": "Sell My Dexcom", "url": "https://sellmydexcom.com/",
                       "telephone": "+1-443-429-1177"},
          "areaServed": {"@type": "City", "name": c['name'],
                         "containedInPlace": {"@type": "State", "name": c['state']}}}
    if c.get('aka'):
        ld['provider']['alternateName'] = c['aka']
    h = HOME
    h = swap(h, '<title>Sell My Dexcom</title>', f'<title>{title}</title>')
    h = swap(h, f'<meta name="description" content="{HOME_DESC}">',
             f'<meta name="description" content="{desc}">\n<link rel="canonical" href="{url}">\n'
             f'<meta property="og:type" content="website">\n<meta property="og:title" content="{title}">\n'
             f'<meta property="og:description" content="{desc}">\n<meta property="og:url" content="{url}">\n'
             f'<script type="application/ld+json">{json.dumps(ld)}</script>')
    h = swap(h, '<h1>Turn unused diabetic supplies into <em>cash</em>.</h1>',
             f"<h1>Sell your unused diabetic supplies in {c['place']} for <em>cash</em>.</h1>")
    h = swap(h, HOME_LEAD,
             f"<p>We buy unopened, unexpired Dexcom G7, Omnipod 5, test strips and more from sellers in {c['towns']}. "
             'Fair offers, free shipping, fast payment.'
             + (f" In {c['place']}, you may also know us as {c['aka']}." if c.get('aka') else '') + '</p>')
    # shared files live at the site root
    h = swap(h, 'src="sam.mp4" poster="sam-poster.jpg"', 'src="/sam.mp4" poster="/sam-poster.jpg"')
    h = swap(h, "fetch('applause.mp3')", "fetch('/applause.mp3')")
    # a city with its own phone number shows it everywhere on its page
    if c.get('phone'):
        a, b, n = c['phone'].split('-')
        for old, new in [('(443) 429-1177', f'({a}) {b}-{n}'), ('+14434291177', f'+1{a}{b}{n}'),
                         ('+1-443-429-1177', f'+1-{a}-{b}-{n}')]:
            assert old in h, old
            h = h.replace(old, new)
        assert '1177' not in h, 'home number left on ' + slug
    # mark this city in the Locations menu
    h = h.replace(f'<a href="/{slug}/">', f'<a href="/{slug}/" aria-current="page">')
    os.makedirs(os.path.join(ROOT, slug), exist_ok=True)
    open(os.path.join(ROOT, slug, 'index.html'), 'w', encoding='utf-8').write(h)
    print(slug, len(h))
