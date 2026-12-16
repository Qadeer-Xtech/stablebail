# Release checklist

Har release par yehi steps — taake koi fix dobara na tootay.

- [ ] Saare fixes commit ho gaye (working tree saaf)
- [ ] `npm run build` — phir poori `lib/` commit karo
      (lib ko haath se edit nahi karna; src hi asal source hai)
- [ ] `npm test` pass
- [ ] package.json version bump (SemVer: fix = patch, feature = minor)
- [ ] README ke version pins current version par
- [ ] CHANGELOG.md mein is version ki entry
- [ ] git tag: v<version>
- [ ] Publish ke baad verify:
  - `npm view @qadeer-xtech/stablebail version`

Raftar ka usool: **fix jama karo, haftay mein ek release.**
Roz ki releases users ko "unstable" ka signal deti hain.
