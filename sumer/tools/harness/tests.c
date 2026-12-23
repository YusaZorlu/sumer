// Logic tests for the new features, driven with a fixed time step. Included by harness.c.
static int fails, passes;

static void Check(bool ok, const char *fmt, ...)
{
    va_list ap;
    va_start(ap, fmt);
    printf("%s: ", ok ? "PASS" : "FAIL");
    vprintf(fmt, ap);
    printf("\n");
    va_end(ap);
    if (ok) passes++;
    else fails++;
}

static Animal *First(int type)
{
    for (int i = 0; i < G.animalCount; i++)
        if (G.animals[i].active && (int)G.animals[i].type == type && G.animals[i].state != ST_DEAD) return &G.animals[i];
    return NULL;
}

static void PlaceAt(float x, float z, float yaw)
{
    G.player.pos = (Vector3){ x, TerrainHeight(x, z), z };
    G.player.yaw = yaw;
    G.player.crouching = false;
    G.player.moving = G.player.running = false;
    G.player.grounded = true;
    SyncSelf();
}

// The world sees the player through G.peers, synced once a frame.
static void Wild(float dt)
{
    SyncSelf();
    UpdateWildlife(dt);
}

static void Calm(Animal *a)
{
    a->state = ST_CALM;
    a->speed = 0;
    a->awareness = 0;
    a->timer = 5;
    a->bite = 0;
}

static void Fly(int steps)
{
    for (int k = 0; k < steps; k++) {
        SyncSelf();
        UpdateArrows(0.01f);
        UpdateWildlife(0.01f);
    }
}

static void TestHerds(void)
{
    int count[MAX_ANIMALS] = { 0 }, type[MAX_ANIMALS], west[MAX_ANIMALS], snakes = 0;
    for (int i = 0; i < G.animalCount; i++) {
        const Animal *a = &G.animals[i];
        count[a->pack]++;
        type[a->pack] = a->type;
        west[a->pack] = a->pos.x < RIVER_X0;
        snakes += a->type == AN_SNAKE;
    }
    int cityPacks = 0, westPacks = 0;
    bool cityOk = true, westOk = true;
    for (int p = 0; p < MAX_ANIMALS; p++) {
        if (!count[p] || type[p] != AN_WOLF) continue;
        if (west[p]) { westPacks++; westOk = westOk && count[p] >= 5; }
        else { cityPacks++; cityOk = cityOk && count[p] == 4; }
    }
    Check(cityPacks == 5 && cityOk, "city-side wolf packs: %d packs of 4", cityPacks);
    Check(westPacks == 3 && westOk, "west-bank wolf packs: %d packs of 5 or 6", westPacks);
    Check(AnimalMaxHp(AN_WOLF) == 78, "wolf health %d (was 60)", AnimalMaxHp(AN_WOLF));
    Check(AnimalMaxHp(AN_BOAR) == 135, "boar health %d (3 x 45)", AnimalMaxHp(AN_BOAR));
    Check(snakes > 0 && snakes <= 6, "snakes: %d in the whole world", snakes);
    bool hidden = true;
    for (int i = 0; i < G.animalCount; i++) {
        const Animal *a = &G.animals[i];
        if (a->type == AN_SNAKE) hidden = hidden && Fertility(a->pos.x, a->pos.z) >= 0.45f && !InsideWalls(a->pos.x, a->pos.z, -6.0f);
    }
    Check(hidden, "snakes lie in green grass outside the walls");
}

// Finds an animal of 'type' and a spot 'range' metres from it (trying four directions) with an open
// line of fire: firm open ground under the archer, nothing solid in the arrow's path (gravity included)
// or the animal's way back, and no other animal near the line. The aim point is 'aimY' up and 'side'
// metres to the side of the animal.
static bool FindShot(int type, float range, float aimY, float side, Animal **out, Vector3 *spot, Vector3 *aim)
{
    static const float dirs[8][2] = { { 1, 0 }, { -1, 0 }, { 0, 1 }, { 0, -1 }, { 0.7071f, 0.7071f }, { -0.7071f, 0.7071f }, { 0.7071f, -0.7071f }, { -0.7071f, -0.7071f } };
    for (int i = 0; i < G.animalCount; i++) {
        Animal *a = &G.animals[i];
        if (!a->active || (int)a->type != type || a->state == ST_DEAD) continue;
        for (int d = 0; d < 8; d++) {
            float dx = dirs[d][0], dz = dirs[d][1], px = a->pos.x + dx * range, pz = a->pos.z + dz * range;
            if (SolidAt(px, pz, 1.0f) || InWater(px, pz) || InsideWalls(px, pz, -6.0f)) continue;
            Vector3 from = { px, TerrainHeight(px, pz) + 1.5f, pz };
            Vector3 to = { a->pos.x - dz * side, a->pos.y + aimY, a->pos.z + dx * side };
            float dist = Vector3Distance(from, to);
            bool open = true;
            for (float s = 0.0f; s < dist - 1.0f && open; s += 0.25f) {
                float t = s / BowSpeed();
                Vector3 p = Vector3Lerp(from, to, s / dist);
                p.y -= 2.5f * t * t;
                open = p.y > TerrainHeight(p.x, p.z) + 0.2f && !PointInSolid(p);
            }
            for (float s = 0.0f; s < range && open; s += 0.25f) {
                float x = a->pos.x + dx * s, z = a->pos.z + dz * s;
                open = !SolidAt(x, z, 0.5f) && !InWater(x, z);
            }
            for (int k = 0; k < G.animalCount && open; k++) {
                const Animal *o = &G.animals[k];
                if (o == a || !o->active || o->state == ST_DEAD) continue;
                Vector2 p = { o->pos.x, o->pos.z };
                Vector2 f = { from.x, from.z }, e = { to.x + dx * -4.0f, to.z + dz * -4.0f };
                Vector2 fe = Vector2Subtract(e, f);
                float u = Clamp(Vector2DotProduct(Vector2Subtract(p, f), fe) / Vector2DotProduct(fe, fe), 0.0f, 1.0f);
                open = Vector2Distance(p, Vector2Add(f, Vector2Scale(fe, u))) > 2.5f;
            }
            if (!open) continue;
            *out = a;
            *spot = (Vector3){ px, 0, pz };
            *aim = to;
            return true;
        }
    }
    return false;
}

static float FacingFrom(Vector3 spot, Vector3 target)
{
    return atan2f(spot.x - target.x, spot.z - target.z);
}

static int BoarsHunting(int pack)
{
    int n = 0;
    for (int i = 0; i < G.animalCount; i++) {
        const Animal *m = &G.animals[i];
        n += m->active && m->type == AN_BOAR && m->pack == pack && m->state == ST_HUNT && m->target == G.self;
    }
    return n;
}

// Shoot one boar of a sounder: the sounder charges like a wolf pack, keeps at it, and gives up when
// you reach the city.
static void TestBoar(void)
{
    Animal *b;
    Vector3 spot, aim;
    if (!FindShot(AN_BOAR, 12.0f, 0.63f, 0.0f, &b, &spot, &aim)) { Check(false, "no boar with an open line of fire"); return; }
    Vector3 dir = Vector3Normalize((Vector3){ b->pos.x - spot.x, 0, b->pos.z - spot.z });
    int mates = 0;
    for (int i = 0; i < G.animalCount; i++) {
        Animal *m = &G.animals[i];
        if (!m->active || m->type != AN_BOAR || m->pack != b->pack || m->state == ST_DEAD) continue;
        Calm(m);
        if (m == b || mates >= 2) continue;
        float side = mates ? 3.0f : -3.0f;
        m->pos.x = b->pos.x + dir.x * 5.0f + dir.z * side;
        m->pos.z = b->pos.z + dir.z * 5.0f - dir.x * side;
        m->pos.y = TerrainHeight(m->pos.x, m->pos.z);
        mates++;
    }
    PlaceAt(spot.x, spot.z, FacingFrom(spot, b->pos));
    G.health = HEALTH_MAX;
    Vector3 from = { G.player.pos.x, G.player.pos.y + 1.5f, G.player.pos.z };
    ShootArrow(from, aim, 1.0f);
    Fly(60);
    Check(b->state == ST_HUNT, "a boar hit by an arrow charges (state %d, hp %d/135)", b->state, b->hp);
    int sounder = BoarsHunting(b->pack);
    Check(sounder >= 1 + mates && strstr(G.msg, "boars") != NULL, "its sounder charges with it: %d boars (\"%s\")", sounder, G.msg);
    float taken = 0, near = 99;
    for (int k = 0; k < 2000; k++) {
        G.health = HEALTH_MAX;
        Wild(0.01f);
        taken += HEALTH_MAX - G.health;
        if (k == 599) Check(taken > 0, "the charging boars gore you (%.0f damage in 6 s)", taken);
        if (k >= 1400) near = fminf(near, XZDist(b->pos, G.player.pos));
    }
    G.health = HEALTH_MAX;
    Check(BoarsHunting(b->pack) == sounder && near < 3.5f, "20 s on they are all still at you (%d boars, closest %.1f m, %.0f damage)", BoarsHunting(b->pack), near, taken);
    PlaceAt(0, 9, 0);
    Wild(0.01f);
    Check(BoarsHunting(b->pack) == 0, "safe in the city: the boars give up (%d still charging)", BoarsHunting(b->pack));
    G.health = HEALTH_MAX;
    for (int i = 0; i < G.animalCount; i++)
        if (G.animals[i].active && G.animals[i].type == AN_BOAR && G.animals[i].state != ST_DEAD) Calm(&G.animals[i]);
}

static void TestArrows(void)
{
    Animal *g;
    Vector3 spot, aim;
    bool found = FindShot(AN_GAZELLE, 24.0f, 1.0f, 2.0f, &g, &spot, &aim);
    Check(found, "a gazelle with an open line of fire");
    if (found) {
        Calm(g);
        PlaceAt(spot.x, spot.z, FacingFrom(spot, g->pos));
        Vector3 from = { G.player.pos.x, G.player.pos.y + 1.5f, G.player.pos.z };
        ShootArrow(from, aim, 1.0f);
        Fly(80);
        Check(g->state == ST_FLEE && g->hp == AnimalMaxHp(AN_GAZELLE), "an arrow whistling past a gazelle makes it bolt (state %d)", g->state);
    }
    Animal *w = First(AN_WOLF);
    if (w) {
        Calm(w);
        G.peers[0].aggro = 0;
        G.peers[0].alone = false;
        G.armor = ARMOR_NONE;
        PlaceAt(w->pos.x + 12, w->pos.z, PI / 2);
        Vector3 from = { G.player.pos.x, G.player.pos.y + 1.5f, G.player.pos.z };
        Vector3 to = { w->pos.x + 3.0f, TerrainHeight(w->pos.x + 3.0f, w->pos.z), w->pos.z };
        ShootArrow(from, to, 1.0f);
        Fly(100);
        Check(w->state == ST_HUNT && G.peers[0].aggro > 0, "an arrow landing near a wolf sets the pack on you (state %d, aggro %.0f)", w->state, G.peers[0].aggro);
        CalmBeasts(-1);
        G.peers[0].aggro = 0;
    }
}

static int MaceRound(int equip)
{
    PlaceAt(260, 470, 0);
    Animal *ws[3];
    int n = 0;
    for (int i = 0; i < G.animalCount && n < 3; i++)
        if (G.animals[i].type == AN_WOLF && G.animals[i].active) ws[n++] = &G.animals[i];
    for (int k = 0; k < n; k++) {
        float a = -0.6f + 0.6f * (float)k;
        ws[k]->pos = (Vector3){ 260 + sinf(a) * 1.8f, 0, 470 - cosf(a) * 1.8f };
        ws[k]->pos.y = TerrainHeight(ws[k]->pos.x, ws[k]->pos.z);
        ws[k]->hp = 60;
        ws[k]->state = ST_HUNT;
    }
    G.equip = equip;
    UpdateCombat(0.0001f);
    MeleeStrike(STRIKE_START);
    MeleeStrike(STRIKE_CONTACT);
    int hit = 0;
    for (int k = 0; k < n; k++) hit += ws[k]->hp < 60;
    for (int k = 0; k < n; k++) ws[k]->state = ST_FLEE;
    return hit;
}

// A swing lands when the weapon comes down on its target (CONTACT_TIME in), not when it starts, and the
// drawn weapon is down at that moment: raised before it, low and forward when it meets.
static void TestSwingContact(void)
{
    PlaceAt(260, 470, 0);
    Animal *w = NULL;
    for (int i = 0; i < G.animalCount && !w; i++)
        if (G.animals[i].type == AN_WOLF && G.animals[i].active) w = &G.animals[i];
    if (!w) {
        Check(false, "a wolf to swing at");
        return;
    }
    w->pos = (Vector3){ 260, TerrainHeight(260, 468.4f), 468.4f };
    w->hp = 60;
    w->state = ST_HUNT;
    G.equip = EQ_MELEE;
    G.swingCool = 0;
    G.hitStop = G.shakeT = 0;
    G.swingT = SWING_TIME;
    G.strikePending = true;
    MeleeStrike(STRIKE_START);
    Check(w->hp == 60, "a club swing does nothing yet as it starts (wolf hp %d)", w->hp);
    float t = 0, landed = -1;
    while (t < SWING_TIME + 0.2f && landed < 0) {
        UpdatePlayer(0.01f, false);
        t += 0.01f;
        w->pos = (Vector3){ 260, TerrainHeight(260, 468.4f), 468.4f };
        if (w->hp < 60) landed = t;
    }
    Check(fabsf(landed - CONTACT_TIME) < 0.025f, "it lands as the club comes down, %.2f s in (contact at %.2f)", landed, CONTACT_TIME);
    Check(G.hitStop > 0 || G.swingT > 0, "the swing holds a moment where it struck");
    Check(WeaponAngle(0.15f) < -80.0f && WeaponAngle(CONTACT_TIME) > 0.0f, "the club is raised before contact (%.0f) and down when it meets (%.0f)",
          WeaponAngle(0.15f), WeaponAngle(CONTACT_TIME));
    Check(fabsf(MaceYaw(CONTACT_TIME)) < 15.0f, "the war mace crosses straight ahead at contact (%.0f degrees)", MaceYaw(CONTACT_TIME));
    w->state = ST_FLEE;
    G.swingT = 0;
    G.hitStop = G.shakeT = 0;
    G.strikePending = false;
}

// Every gate of the city has guards standing at it, and keeps them in a PvP game: only the guards on the
// ziggurat's terrace go.
// A chosen look survives packing for the network, and the townsfolk are not all alike.
// Water is waded, not crossed by boat: canals cost 60% of your speed, the river 85%; the ferry is gone.
static void TestWading(void)
{
    float canal = WadeSpeed(0, 89), river = WadeSpeed(-139, 0), land = WadeSpeed(10, 20);
    Check(fabsf(canal - 0.4f) < 0.01f && fabsf(river - 0.15f) < 0.01f && land == 1.0f,
          "wading: a canal leaves %.0f%% of your speed, the river %.0f%%, dry land %.0f%%", canal * 100, river * 100, land * 100);
    G.player.pos = G.stations[STN_FERRY_E];
    FindTarget(true);
    Check(!(G.target.kind == TGT_STATION && (G.target.index == STN_FERRY_E || G.target.index == STN_FERRY_W)), "there is no ferry to take at the old landing stage");
}

// A chosen look survives packing for the network, and the townsfolk are not all alike.
static void TestLooks(void)
{
    Look l = PlayerLook(1, PackStyle(HAIR_BUN, BEARD_LONG, DRESS_SHAWL, JEWEL_BEADS), ARMOR_BRONZE);
    Check(l.hairStyle == HAIR_BUN && l.beard == BEARD_LONG && l.dress == DRESS_SHAWL && l.jewel == JEWEL_BEADS && l.armor == ARMOR_BRONZE,
          "a chosen look comes back from its packed byte (hair %d beard %d dress %d jewel %d armor %d)", l.hairStyle, l.beard, l.dress, l.jewel, l.armor);
    int dresses[DRESS_KINDS] = { 0 }, women = 0, beards = 0;
    for (unsigned i = 0; i < 60; i++) {
        Look t = PersonLook(LOOK_TOWN, i, (Color){ 150, 90, 70, 255 });
        dresses[t.dress]++;
        women += t.woman;
        beards += t.beard != BEARD_NONE;
        if (t.woman && t.beard != BEARD_NONE) beards += 1000;
    }
    int kinds = 0;
    for (int k = 0; k < DRESS_KINDS; k++) kinds += dresses[k] > 0;
    Check(kinds == DRESS_KINDS && women >= 12 && women <= 40 && beards < 1000, "60 townsfolk wear all %d kinds of dress, %d are women, no woman has a beard", kinds, women);
    Look g = PersonLook(LOOK_GUARD, 3, (Color){ 120, 100, 80, 255 });
    Check(g.head == HEAD_HELMET && g.armor == ARMOR_BRONZE, "a guard wears a bronze helmet and the studded cloak");
}

static void TestGateGuards(void)
{
    static const float gates[5][2] = { { 0, 72 }, { -36.5f, -80 }, { 92, 9 }, { -86, 26 }, { -94, -10 } };
    static Villager saved[MAX_VILLAGERS];
    int count = G.villagerCount;
    memcpy(saved, G.villagers, sizeof(saved));
    for (int pass = 0; pass < 2; pass++) {
        if (pass) RemoveZigguratGuards();
        int guarded = 0, high = 0;
        for (int g = 0; g < 5; g++) {
            int n = 0;
            for (int i = 0; i < G.villagerCount; i++) {
                const Villager *v = &G.villagers[i];
                if (v->kind == NPC_GUARD && v->speed <= 0 && XZDist(v->a, (Vector3){ gates[g][0], 0, gates[g][1] }) < 10.0f) n++;
            }
            guarded += n >= 2;
        }
        for (int i = 0; i < G.villagerCount; i++) high += G.villagers[i].kind == NPC_GUARD && G.villagers[i].a.y >= 5.0f && !G.villagers[i].crouch && !G.villagers[i].perch;
        Check(guarded == 5, "%s: two guards stand at each of the city's 5 gates (%d gates guarded)", pass ? "PvP" : "alone", guarded);
        if (pass) Check(high == 0, "PvP: no guards left on the ziggurat's terrace (%d)", high);
    }
    G.villagerCount = count;
    memcpy(G.villagers, saved, sizeof(saved));
}

static void TestMace(void)
{
    G.hasMace = true;
    int mace = MaceRound(EQ_MACE), club = MaceRound(EQ_MELEE);
    G.hitStop = G.shakeT = 0;   // the blows' feel, which GameUpdate would let fade
    Check(mace == 3, "one war mace swing strikes all %d wolves in front", mace);
    Check(club == 1, "a club strikes only one (%d)", club);
    G.equip = EQ_BOW;
}

static void TestSnake(void)
{
    Animal *s = First(AN_SNAKE);
    if (!s) { Check(false, "no snake"); return; }
    Calm(s);
    s->lair = s->pos;
    PlaceAt(s->pos.x + 6, s->pos.z, PI / 2);
    G.health = HEALTH_MAX;
    for (int k = 0; k < 100; k++) Wild(0.02f);
    Check(s->state == ST_CALM && AnimalHidden(s), "a snake 6 m away stays hidden in its grass");
    PlaceAt(s->pos.x + 2.0f, s->pos.z, PI / 2);
    G.player.crouching = true;
    for (int k = 0; k < 100; k++) Wild(0.02f);
    Check(s->state == ST_CALM, "crouching, you can creep within 2 m unnoticed");
    G.player.crouching = false;
    Wild(0.02f);
    Check(s->state == ST_ALERT, "standing up 2 m away, it rears and hisses first (state %d)", s->state);
    for (int k = 0; k < 30; k++) Wild(0.02f);
    Check(G.health > HEALTH_MAX - 1.0f, "no bite during the hiss (health %.0f)", G.health);
    for (int k = 0; k < 100; k++) Wild(0.02f);
    Check(G.health < HEALTH_MAX, "then it strikes (health %.0f)", G.health);
    PlaceAt(s->pos.x + 20, s->pos.z, PI / 2);
    for (int k = 0; k < 300; k++) Wild(0.02f);
    Check(s->state == ST_CALM, "it settles back into the grass when you leave");
    G.health = HEALTH_MAX;
}

static void TestHerbs(void)
{
    G.health = 50;
    G.herbT = 0;
    BagAdd(IT_HERB, 3);
    int before = BagCount(IT_HERB);
    bool used = UseHerb();
    Check(used && G.health == 60 && G.herbT == HERB_SECONDS && BagCount(IT_HERB) == before - 1,
          "chewing an herb: +10 health now and %d s of fast healing", (int)G.herbT);
    G.health = HEALTH_MAX;
    Check(!UseHerb(), "an herb is not wasted when you are not hurt");
    BagRemove(IT_HERB, 99);
    int herbs = 0;
    for (int i = 0; i < G.resCount; i++) herbs += G.res[i].kind == RES_HERB;
    int west = 0;
    for (int i = 0; i < G.resCount; i++) west += G.res[i].kind == RES_HERB && G.res[i].pos.x < RIVER_X0;
    Check(herbs > 40 && west > herbs / 2, "%d herb plants, %d of them across the river", herbs, west);
    int buyers = 0;
    for (int t = 0; t < TR_COUNT; t++)
        for (int k = 0; k < G.traders[t].offerCount; k++)
            if (G.traders[t].offers[k].in1 == IT_HERB) buyers++;
    Check(buyers >= 4, "%d traders take herbs in barter", buyers);
}

static void TestPrompts(void)
{
    static const char *const expect[RES_KINDS] = {
        "[E] Pick dates", "[E] Cut reeds (-1 food)", "[E] Chop wood (hard work: -8 food)", "[E] Dig clay (hard work: -2 food)",
        "[E] Mine copper ore (hard work: -16 food)", "[E] Cast your net (-1.5 food)", "[E] Gather herbs (-1 food)",
    };
    for (int k = 0; k < RES_KINDS; k++) {
        int r = -1;
        for (int i = 0; i < G.resCount && r < 0; i++)
            if ((int)G.res[i].kind == k && !G.res[i].farm && G.res[i].regrow <= 0 && !WestBank(G.res[i].pos.x)) r = i;
        if (r < 0) { Check(false, "no resource of kind %d", k); continue; }
        PlaceAt(G.res[r].pos.x + 0.6f, G.res[r].pos.z, 0);
        G.food = 80;
        G.panel = PANEL_NONE;
        G.sleeping = false;
        GameUpdate();
        Check(strcmp(G.promptE, expect[k]) == 0, "prompt \"%s\"", G.promptE);
    }
}

static void TestTrade(void)
{
    bool others = true, herder = true, shepherd = false;
    for (int t = 0; t < TR_COUNT; t++) {
        const Trader *tr = &G.traders[t];
        for (int k = 0; k < tr->offerCount; k++) {
            const Offer *o = &tr->offers[k];
            bool fleece = o->kind == OUT_ITEM && (o->out == IT_SHEEPSKIN || o->out == IT_SHEEP);
            if (t == TR_SHEPHERD) shepherd = shepherd || fleece;
            else if (fleece) others = false;
            if (t == TR_HERDER && (o->kind != OUT_ITEM || (o->out != IT_MILK && o->out != IT_COWHIDE) || o->in1 == IT_WASTE)) herder = false;
        }
    }
    Check(shepherd && others, "only the herders' shepherd sells sheepskin and sheep");
    Check(herder, "the city's cattle herder deals only in milk and cowhide, no plant waste");
    bool mace = false;
    for (int k = 0; k < G.traders[TR_SMITH].offerCount; k++) mace = mace || G.traders[TR_SMITH].offers[k].kind == OUT_MACE;
    Check(mace, "the smith sells the war mace");
    Vector3 h = VillageCenter(VIL_HUNTERS), s = VillageCenter(VIL_HERDERS);
    Check(XZDist(G.traders[TR_HUNTER].pos, h) < 20 && XZDist(G.traders[TR_SHEPHERD].pos, s) < 20, "hunter and shepherd stand in their villages");
}

static void TestPeople(void)
{
    int travellers = 0;
    bool onRoad = true;
    for (int i = 0; i < G.villagerCount; i++) {
        const Villager *v = &G.villagers[i];
        if (v->kind != NPC_TRAVELLER) continue;
        travellers++;
        Vector3 p = VillagerPos(v);
        onRoad = onRoad && RoadDistance(p.x, p.z) < 0.5f && !InsideWalls(p.x, p.z, 0.0f);
    }
    Check(travellers >= 3 && onRoad, "%d travellers, all on roads outside the walls", travellers);

    // Walk them for two minutes; whoever crosses the east canal does it on the bridge deck.
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].road == ROAD_EAST && G.villagers[i].dir < 0) G.villagers[i].t = 45.0f / RoadLength(ROAD_EAST);
    float t0[MAX_VILLAGERS];
    for (int i = 0; i < G.villagerCount; i++) t0[i] = G.villagers[i].t;
    float bridgeY = 99;
    bool stayed = true;
    for (int k = 0; k < 2400; k++) {
        CollectBodies();
        UpdateVillage(0.05f);
        for (int i = 0; i < G.villagerCount; i++) {
            const Villager *v = &G.villagers[i];
            if (v->kind != NPC_TRAVELLER) continue;
            Vector3 p = VillagerPos(v);
            if (fabsf(p.x - 122) < 1.5f && fabsf(p.z - 9) < 3) bridgeY = fminf(bridgeY, p.y);
            if (RoadDistance(p.x, p.z) > 0.5f) stayed = false;
        }
    }
    bool moved = true;
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].kind == NPC_TRAVELLER) moved = moved && fabsf(G.villagers[i].t - t0[i]) > 0.05f;
    Check(moved && stayed, "travellers keep walking their roads");
    Check(bridgeY < 99 && bridgeY > 0.25f, "a traveller crossing the canal bridge walks on its deck (lowest y %.2f)", bridgeY);

    UpdateCaravans(0.0f);
    for (int k = 0; k < 400; k++) UpdateCaravans(0.05f);
    UpdateCombat(0.0001f);
    int guards = 0, active = 0, raiders = 0, barbarians = 0;
    float raiderHp = 0, barbarianHp = 0;
    for (int c = 0; c < MAX_CARAVANS; c++) active += G.caravans[c].state != CV_AWAY;
    for (int i = 0; i < FighterCount(); i++) {
        Vector3 pos;
        float hp, maxHp;
        const char *name;
        bool hostile, dead;
        FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead);
        if (strcmp(name, "Caravan guard") == 0) guards++;
        if (strcmp(name, "Raider") == 0) { raiders++; raiderHp = maxHp; }
        if (strcmp(name, "Barbarian") == 0) { barbarians++; barbarianHp = maxHp; }
    }
    Check(active > 0 && guards == 2 * active, "%d caravans on the road, %d caravan guards", active, guards);
    Check(raiders == 8 && barbarians == 8, "%d raiders east of the river, %d barbarians (and their bowmen) west", raiders, barbarians);
    Check(raiderHp > 190 && barbarianHp == 2 * raiderHp, "raiders tougher (%.0f, was 190), barbarians twice that (%.0f)", raiderHp, barbarianHp);
}

// Townsfolk walk the streets from crossing to crossing, keep out of the walls, and get round (or
// turn back from) someone standing in the way, never walking through them.
static void TestStreets(void)
{
    static bool seen[MAX_VILLAGERS][32];
    int list[MAX_VILLAGERS], walkers = 0, nodes = StreetNodeCount();
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].from >= 0) list[walkers++] = i;
    memset(seen, 0, sizeof(seen));
    PlaceAt(150, 150, 0);
    bool clear = true, inside = true;
    Vector3 bad = { 0 }, last[MAX_VILLAGERS];
    float jump = 0;
    int right = 0, samples = 0;
    for (int n = 0; n < walkers; n++) last[n] = VillagerPos(&G.villagers[list[n]]);
    for (int k = 0; k < 6000; k++) {
        CollectBodies();
        UpdateVillage(0.05f);
        for (int n = 0; n < walkers; n++) {
            const Villager *v = &G.villagers[list[n]];
            Vector3 p = VillagerPos(v);
            jump = fmaxf(jump, XZDist(p, last[n]));
            last[n] = p;
            if (v->moving) {
                samples++;
                right += v->side < -0.3f;
            }
            seen[n][v->to] = true;
            if (SolidAt(p.x, p.z, 0.15f)) { clear = false; bad = p; }
            if (!InsideWalls(p.x, p.z, -2.0f)) { inside = false; bad = p; }
        }
    }
    int least = 99, reached = 0;
    for (int n = 0; n < walkers; n++) {
        int c = 0;
        for (int j = 0; j < nodes; j++) c += seen[n][j];
        least = c < least ? c : least;
    }
    for (int j = 0; j < nodes; j++) {
        bool any = false;
        for (int n = 0; n < walkers; n++) any = any || seen[n][j];
        reached += any;
    }
    Check(walkers >= 10 && least >= 3, "%d townsfolk walk the streets; in 5 minutes each reached %d or more crossings", walkers, least);
    char missed[64] = "";
    for (int j = 0; j < nodes; j++) {
        bool any = false;
        for (int n = 0; n < walkers; n++) any = any || seen[n][j];
        if (!any) snprintf(missed + strlen(missed), sizeof(missed) - strlen(missed), " %d", j);
    }
    Check(reached >= nodes - 2, "between them they reached %d of the %d crossings (missed:%s)", reached, nodes, missed[0] ? missed : " none");
    Check(clear && inside, "nobody walked into a wall or out of the city (%.1f,%.1f)", bad.x, bad.z);
    Check(jump < 0.15f, "no one jumps, not even turning a corner (longest step %.3f m in 0.05 s)", jump);
    Check(right > samples * 6 / 10, "walking, they keep to the right of the street %d%% of the time", samples ? right * 100 / samples : 0);

    // Stand in a townsman's way on the main street.
    Villager *v = &G.villagers[list[0]];
    SetStreet(v, 1, 2);
    v->t = 0.3f;
    v->side = -1.0f;
    v->wait = v->stuck = 0;
    Villager ahead = *v;
    ahead.t += 2.5f / 30.0f;
    Vector3 block = VillagerLanePos(&ahead);
    PlaceAt(block.x, block.z, 0);
    float closest = 99;
    bool past = false, back = false;
    for (int k = 0; k < 400 && !past && !back; k++) {
        CollectBodies();
        UpdateVillage(0.05f);
        Vector3 p = VillagerPos(v);
        closest = fminf(closest, XZDist(p, G.player.pos));
        if (v->from == 1 && v->to == 2) past = p.z > block.z + 1.0f;
        else back = true;
    }
    Check((past || back) && closest > 0.6f, "a townsman blocked by you %s (closest %.2f m)", past ? "steps round you" : back ? "turns back" : "is stuck", closest);
    PlaceAt(150, 150, 0);
}

// Points the third-person bow crosshair at 'at' (as the player would with the mouse) and lets fly
// with the given draw. True when the arrow strikes person 'who'.
static bool ShootPersonAt(int who, Vector3 at, float draw, float *miss)
{
    Player *p = &G.player;
    p->aiming = true;
    p->draw = draw;
    G.firstPerson = false;
    G.camShoulder = 1.0f;
    for (int k = 0; k < 30; k++) {
        FollowCamera(1.0f);
        G.camShoulder = 1.0f;
        Vector3 f = Vector3Normalize(Vector3Subtract(at, G.cam.position));
        p->yaw = atan2f(-f.x, -f.z);
        p->pitch = asinf(-f.y);
    }
    FollowCamera(1.0f);
    Vector3 right = { cosf(p->yaw), 0, -sinf(p->yaw) }, fwd = { -sinf(p->yaw), 0, -cosf(p->yaw) };
    Vector3 from = { p->pos.x, p->pos.y + 1.5f, p->pos.z };
    from = Vector3Add(from, Vector3Add(Vector3Scale(right, -0.2f), Vector3Scale(fwd, 0.7f)));
    float hp0, hp, maxHp;
    Vector3 pos;
    const char *name;
    bool hostile, dead;
    FighterInfo(who, &pos, &hp0, &maxHp, &name, &hostile, &dead);
    int a = ShootArrow(from, AimPoint(), draw);
    // Where the arrow passes the target: its closest approach to the aimed point.
    *miss = 99;
    for (int k = 0; k < 300 && a >= 0 && G.arrows[a].flying; k++) {
        Vector3 before = G.arrows[a].pos;
        Fly(1);
        Vector3 after = G.arrows[a].pos, ab = Vector3Subtract(after, before);
        float len2 = Vector3DotProduct(ab, ab);
        float u = len2 > 0 ? Clamp(Vector3DotProduct(Vector3Subtract(at, before), ab) / len2, 0.0f, 1.0f) : 0.0f;
        *miss = fminf(*miss, Vector3Distance(Vector3Add(before, Vector3Scale(ab, u)), at));
    }
    FighterInfo(who, &pos, &hp, &maxHp, &name, &hostile, &dead);
    p->aiming = false;
    p->draw = 0;
    return hp < hp0;
}

// A townsman stands in the open; the crosshair on his chest must be where the arrow goes, near or far,
// fully drawn or not.
static void TestAim(void)
{
    // Open ground east of the city with nothing in the way for 40 m to the north.
    float sx = 0, sz = 0;
    bool found = false;
    for (float x = 140; x < 400 && !found; x += 7)
        for (float z = -200; z < 200 && !found; z += 7) {
            bool open = true;
            for (float d = -2; d <= 42 && open; d += 1.0f)
                open = !SolidAt(x, z - d, 1.5f) && !InWater(x, z - d) && fabsf(TerrainHeight(x, z - d) - TerrainHeight(x, z)) < 1.5f &&
                       RoadDistance(x, z - d) > 6.0f;
            if (open) { sx = x; sz = z; found = true; }
        }
    if (!found) { Check(false, "no open ground for the aim test"); return; }
    CollectBodies();
    CollectFighters();
    int who = FighterByOwner(OWNER_VILLAGER + 0);
    Villager *v = &G.villagers[0];
    static const float dists[] = { 3, 6, 10, 20, 35 };
    static const float draws[] = { 1.0f, 0.5f };
    int hits = 0, shots = 0;
    char log[512] = "";
    for (int di = 0; di < 5; di++)
        for (int k = 0; k < 2; k++) {
            PlaceAt(sx, sz, 0);
            float tz = sz - dists[di];
            v->vit = (Vitals){ .hp = 120, .target = -1, .used = true, .override = true, .at = { sx, TerrainHeight(sx, tz), tz } };
            CollectFighters();
            who = FighterByOwner(OWNER_VILLAGER + 0);
            float miss;
            bool hit = ShootPersonAt(who, (Vector3){ sx, v->vit.at.y + 1.1f, tz }, draws[k], &miss);
            shots++;
            hits += hit;
            snprintf(log + strlen(log), sizeof(log) - strlen(log), " %.0fm/%.0f%%:%s(%.2f)", dists[di], draws[k] * 100, hit ? "hit" : "MISS", miss);
        }
    v->vit = (Vitals){ .used = false };
    CollectFighters();
    Check(hits == shots, "the crosshair on a person's chest hits them, near and far: %d of %d;%s", hits, shots, log);
}


static void RunCombat(float seconds)
{
    for (float t = 0; t < seconds; t += 0.05f) {
        SyncSelf();
        CollectBodies();
        UpdateCombat(0.05f);
    }
}

static int VillagerWhere(int kind, bool (*ok)(Vector3))
{
    for (int i = 0; i < G.villagerCount; i++)
        if ((int)G.villagers[i].kind == kind && !G.villagers[i].vit.dead && ok(VillagerPos(&G.villagers[i]))) return i;
    return -1;
}
static bool FarEast(Vector3 p) { return p.x > 160.0f; }
static bool AtHunters(Vector3 p) { return VillageAt(p) == VIL_HUNTERS; }
static bool Anywhere(Vector3 p) { (void)p; return true; }

static void Stand(int villager, float x, float z)
{
    Vitals *v = &G.villagers[villager].vit;
    CollectFighters();
    v->override = true;
    v->at = (Vector3){ x, GroundHeight(x, z, 2.0f), z };
}

// A guard who has to go round the ziggurat to reach a wanted player behind it gets there.
static void TestGuardRound(void)
{
    G.self = G.actor = 0;
    G.health = 1e6f;
    RespawnPeople();
    // The guard who walks the precinct's west side, stopped half way along it; the player behind the ziggurat's
    // north-east, within the guard's reach but out of a straight line.
    int g = -1;
    for (int i = 0; i < G.villagerCount && g < 0; i++)
        if (G.villagers[i].kind == NPC_GUARD && G.villagers[i].a.x < -23.0f && G.villagers[i].a.x > -25.0f) g = i;
    if (g < 0) {
        Check(false, "no guard walks the precinct's west side");
        return;
    }
    G.villagers[g].t = 0.5f;
    G.villagers[g].speed = 0;
    Stand(g, -24, -35);
    Vitals *v = &G.villagers[g].vit;
    PlaceAt(2, -62, 0);
    G.peers[0].wanted = 200;
    v->hostile = 200;
    v->target = 0;
    float closest = 1e9f;
    for (float t = 0; t < 40; t += 0.05f) {
        SyncSelf();
        CollectBodies();
        UpdateCombat(0.05f);
        closest = fminf(closest, XZDist(v->at, G.player.pos));
        if (getenv("TRACE") && fmodf(t, 2.0f) < 0.05f) printf("  t %.0f guard (%.1f,%.1f) override %d hostile %.0f target %d\n", t, v->at.x, v->at.z, v->override, v->hostile, v->target);
    }
    Check(closest < 4.0f, "a guard goes round the ziggurat to the wanted player behind it (closest %.1f m)", closest);
    G.peers[0].wanted = 0;
    G.health = HEALTH_MAX;
    RespawnPeople();
}

// Wolves run round a tree between them and their prey, keep a body apart in the pack, and a badly hurt
// wolf fights on while its pack is beside it and limps away only once it is alone.
static void HuntFor(float secs, const Animal *w, float *closest)
{
    for (float t = 0; t < secs; t += 0.02f) {
        G.peers[0].aggro = 90;
        Wild(0.02f);
        if (closest) *closest = fminf(*closest, XZDist(w->pos, G.player.pos));
    }
}

static void TestWolfWays(void)
{
    G.self = G.actor = 0;
    G.health = 1e6f;
    Animal *w = First(AN_WOLF);
    const Box *tree = NULL;
    for (int i = 0; i < G.boxCount && !tree; i++) {
        const Box *b = &G.boxes[i];
        if (b->solid && !b->built && !b->water && b->size.x < 1.2f && b->size.y > 2.0f && b->pos.x > RIVER_X1 + 30 &&
            !InsideWalls(b->pos.x, b->pos.z, -30.0f) && FreeSpot(b->pos.x - 5, b->pos.z, 0.6f) && FreeSpot(b->pos.x + 5, b->pos.z, 0.6f) &&
            !SolidAt(b->pos.x - 2.5f, b->pos.z, 0.6f) && !SolidAt(b->pos.x + 2.5f, b->pos.z, 0.6f))
            tree = b;
    }
    if (!w || !tree) {
        Check(false, "a wolf and a lone tree on the plain");
        return;
    }
    CalmBeasts(-1);
    for (int i = 0; i < G.animalCount; i++)   // the rest of the world's beasts out of the way
        if (&G.animals[i] != w) G.animals[i].pos.x += 3000;
    PlaceAt(tree->pos.x + 5, tree->pos.z, 0);
    w->pos = (Vector3){ tree->pos.x - 5, TerrainHeight(tree->pos.x - 5, tree->pos.z), tree->pos.z };
    w->hp = AnimalMaxHp(AN_WOLF);
    w->state = ST_HUNT;
    w->target = 0;
    w->timer = 0;
    float closest = 1e9f;
    HuntFor(4, w, &closest);
    Check(closest < 1.6f, "a wolf runs round a tree between it and its prey (closest %.1f m)", closest);

    // Its pack with it: four hunting from one side do not end up standing in one another.
    Animal *pack[4] = { w };
    int n = 1;
    for (int i = 0; i < G.animalCount && n < 4; i++)
        if (&G.animals[i] != w && G.animals[i].type == AN_WOLF && G.animals[i].pack == w->pack && G.animals[i].active) pack[n++] = &G.animals[i];
    PlaceAt(tree->pos.x + 14, tree->pos.z, 0);
    for (int k = 0; k < n; k++) {
        Vector3 p = { tree->pos.x + 4, 0, tree->pos.z - 1.5f + (float)k };
        p.y = TerrainHeight(p.x, p.z);
        pack[k]->pos = p;
        pack[k]->hp = AnimalMaxHp(AN_WOLF);
        pack[k]->state = ST_HUNT;
        pack[k]->target = 0;
        pack[k]->timer = 0;
    }
    HuntFor(3, w, NULL);
    float apart = 1e9f;
    for (int i = 0; i < n; i++)
        for (int j = i + 1; j < n; j++) apart = fminf(apart, XZDist(pack[i]->pos, pack[j]->pos));
    Check(n == 4 && apart > 0.8f, "a pack of %d at its prey keeps a body apart (nearest two %.2f m)", n, apart);

    w->hp = AnimalMaxHp(AN_WOLF) / 3;
    HuntFor(1, w, NULL);
    Check(w->state == ST_HUNT, "a badly hurt wolf fights on beside its pack (state %d)", w->state);
    for (int k = 1; k < n; k++) pack[k]->pos.x += 3000;
    HuntFor(0.1f, w, NULL);
    Check(w->state == ST_FLEE, "alone, it limps away (state %d)", w->state);

    for (int i = 0; i < G.animalCount; i++)
        if (G.animals[i].pos.x > 2000) G.animals[i].pos.x -= 3000;
    CalmBeasts(-1);
    G.peers[0].aggro = 0;
    G.health = HEALTH_MAX;
}

// Two bands of bandits, two swordsmen and an archer each, stronger than raiders, roam far from the city
// and the villages, off the world's edge, and rest now and then, never on a road.
static void TestBandits(void)
{
    G.self = G.actor = 0;
    PlaceAt(3, 4, 0);
    CollectFighters();
    int bandits = 0, archers = 0;
    float raiderHp = 0, banditHp = 0;
    for (int i = 0; i < FighterCount(); i++) {
        Vector3 p;
        float hp, max;
        const char *name;
        bool hostile, dead;
        FighterInfo(i, &p, &hp, &max, &name, &hostile, &dead);
        if (strcmp(name, "Raider") == 0) raiderHp = max;
        if (strncmp(name, "Bandit", 6) == 0) {
            bandits++;
            archers += strcmp(name, "Bandit archer") == 0;
            banditHp = max;
        }
    }
    Check(bandits == 6 && archers == 2, "two bands of three bandits, an archer in each (%d bandits, %d archers)", bandits, archers);
    Check(banditHp > raiderHp && raiderHp > 0, "a bandit is tougher than a raider (%.0f against %.0f)", banditHp, raiderHp);

    float nearCity = 1e9f, nearVillage = 1e9f, edge = 0, moved[BANDS] = { 0 }, restRoad = 1e9f, spread = 0;
    int rests = 0;
    Vector3 last[BANDS];
    bool wasStill[BANDS] = { false };
    for (int b = 0; b < BANDS; b++) last[b] = G.raiders[MAX_RAIDERS - BANDS * 3 + b * 3].pos;
    if (getenv("TRACE")) printf("  bands start at (%.1f,%.1f) and (%.1f,%.1f)\n", last[0].x, last[0].z, last[1].x, last[1].z);
    for (float t = 0; t < 900; t += 0.1f) {
        CollectBodies();
        UpdateRaiders(0.1f);
        for (int b = 0; b < BANDS; b++) {
            const Raider *lead = &G.raiders[MAX_RAIDERS - BANDS * 3 + b * 3];
            Vector3 p = lead->pos;
            nearCity = fminf(nearCity, hypotf(p.x, p.z - CITY_Z));
            for (int v = 0; v < VILLAGES; v++) nearVillage = fminf(nearVillage, XZDist(p, VillageCenter(v)));
            edge = fmaxf(edge, fmaxf(fabsf(p.x), fabsf(p.z)));
            moved[b] += XZDist(p, last[b]);
            last[b] = p;
            if (!lead->moving && !wasStill[b]) {
                rests++;
                restRoad = fminf(restRoad, RoadDistance(p.x, p.z));
            }
            wasStill[b] = !lead->moving;
            if (lead->moving)
                for (int k = 1; k < 3; k++) {
                    const Raider *m = &G.raiders[MAX_RAIDERS - BANDS * 3 + b * 3 + k];
                    if (getenv("TRACE") && XZDist(p, m->pos) > 6 && fmodf(t, 0.5f) < 0.1f)
                        printf("  t %.0f band %d lead (%.1f,%.1f) member %d (%.1f,%.1f) water %d solid %d\n", t, b, p.x, p.z, k, m->pos.x, m->pos.z,
                               InWater(m->pos.x, m->pos.z), SolidAt(m->pos.x, m->pos.z, 0.6f));
                    spread = fmaxf(spread, XZDist(p, m->pos));
                }
        }
    }
    Check(moved[0] > 150 && moved[1] > 150, "both bands roam (%.0f m and %.0f m in 15 minutes)", moved[0], moved[1]);
    Check(nearCity > 200 && nearVillage > 100, "far from the city (%.0f m) and the villages (%.0f m)", nearCity, nearVillage);
    Check(edge < WORLD_LIMIT - 50, "away from the edge of the world (%.0f m from the middle at most)", edge);
    Check(rests > 0 && restRoad > 8, "they stop now and then (%d times), never on a road (%.0f m from one at least)", rests, restRoad);
    Check(spread < 12, "the band keeps together on the move (%.1f m apart at most)", spread);

    // Someone walking up to a band is set upon.
    const Raider *lead = &G.raiders[MAX_RAIDERS - BANDS * 3];
    PlaceAt(lead->pos.x + 8, lead->pos.z, 0);
    G.health = HEALTH_MAX;
    for (int k = 0; k < 40; k++) {
        CollectBodies();
        UpdateRaiders(0.05f);
        UpdateCombat(0.05f);
    }
    Check(G.raiders[MAX_RAIDERS - BANDS * 3].vit.hostile > 0 && G.raiders[MAX_RAIDERS - BANDS * 3].vit.target == 0,
          "the bandits go for a player who walks up to them");
    ForgetFights(0);
    RespawnPeople();
    G.health = HEALTH_MAX;
    PlaceAt(3, 4, 0);
}

// The dev console's commands do what they say.

// The ziggurat is lived in: people at work in its rooms, and the guards off duty stay in a PvP game.
static void TestTempleLife(void)
{
    int inside = 0, resting = 0;
    for (int i = 0; i < G.villagerCount; i++) {
        const Villager *v = &G.villagers[i];
        if (InTempleInterior(v->a)) inside++;
        resting += v->kind == NPC_GUARD && v->crouch && v->a.y > 5.0f && InTempleInterior(v->a);
    }
    Check(inside >= 12 && resting == 2, "%d people inside the ziggurat, %d guards off duty in their room", inside, resting);
    CollectFighters();
    Check(G.villagerCount < MAX_VILLAGERS && FighterCount() < MAX_FIGHTERS, "room to spare: %d of %d people, %d of %d fighters", G.villagerCount,
          MAX_VILLAGERS, FighterCount(), MAX_FIGHTERS);
    static Villager saved[MAX_VILLAGERS];
    int before = G.villagerCount;
    memcpy(saved, G.villagers, sizeof(saved));
    RemoveZigguratGuards();
    int kept = 0;
    for (int i = 0; i < G.villagerCount; i++) kept += G.villagers[i].kind == NPC_GUARD && G.villagers[i].crouch && InTempleInterior(G.villagers[i].a);
    Check(before - G.villagerCount == 3 && kept == 2, "PvP takes the three guards on duty (%d gone) and leaves the two at supper", before - G.villagerCount);
    memcpy(G.villagers, saved, sizeof(saved));
    G.villagerCount = before;
}

// The torch: it takes a second to take up, goes down while weapons change, burns only after dark, others see
// it and it lights the way; a woman's body has no beard.
// Bark, leaves, tilled earth and straw are tagged for the shaders' grain; the open land has its
// shrubs, dead wood and stones, none of them in the way, and the world still fits its boxes.
static void TestWilds(void)
{
    int tag[5] = { 0 }, wood = 0, solidWild = 0;
    for (int i = 0; i < G.boxCount; i++) {
        const Box *b = &G.boxes[i];
        if (b->water || b->glow || b->color.a < 251 || b->color.a > 254) continue;
        tag[255 - b->color.a]++;
        if (b->color.a == 254 && b->size.y < 0.7f && !InsideWalls(b->pos.x, b->pos.z, 0)) wood++;
        if (b->solid && b->color.a == 253 && b->shape == SHAPE_CONE) solidWild++;
    }
    Check(tag[1] > 100 && tag[2] > 300 && tag[3] > 20 && tag[4] > 40, "tagged bark %d, leaves %d, earth %d, straw %d", tag[1], tag[2], tag[3], tag[4]);
    Check(wood >= 60, "fallen wood out on the land: %d", wood);
    Check(solidWild == 0, "shrubs do not block the way (%d do)", solidWild);
    Check(G.boxCount < MAX_BOXES - 1500, "boxes %d of %d", G.boxCount, MAX_BOXES);
}

// The faster ways give the same answers: the grid of boxes finds what a scan of every box finds, people
// behind the camera are skipped and those before it kept, and another player seen ten times a second
// walks on smoothly between updates instead of lagging behind.
static void TestFaster(void)
{
    int wrong = 0;
    for (int k = 0; k < 3000; k++) {
        float x = RandF(-WORLD_LIMIT, WORLD_LIMIT), z = RandF(-WORLD_LIMIT, WORLD_LIMIT);
        if (k < 1500) {   // half of them in the city, where the boxes are thick
            x = RandF(-110, 110);
            z = RandF(-100, 90);
        }
        float h = TerrainHeight(x, z), y = h + RandF(0, 12);
        bool solid = false;
        for (int i = 0; i < G.boxCount; i++) {
            const Box *b = &G.boxes[i];
            if (!b->solid || b->water) continue;
            bool in = fabsf(x - b->pos.x) <= b->size.x / 2 && fabsf(z - b->pos.z) <= b->size.z / 2;
            float top = b->pos.y + b->size.y / 2;
            if (in && top > h && top <= y + STEP_HEIGHT) h = top;
            if (!b->over && fabsf(x - b->pos.x) <= b->size.x / 2 + 0.5f && fabsf(z - b->pos.z) <= b->size.z / 2 + 0.5f && top > TerrainHeight(x, z) + 0.6f) solid = true;
        }
        wrong += GroundHeight(x, z, y) != h || SolidAt(x, z, 0.5f) != solid;
    }
    Check(wrong == 0, "the grid of boxes answers as a scan of all %d boxes does (%d of 3000 differ)", G.boxCount, wrong);

    Camera cam = G.cam;
    G.cam.position = (Vector3){ 0, 2, 0 };
    G.cam.target = (Vector3){ 0, 2, 10 };
    G.cam.fovy = 70;
    Check(InView((Vector3){ 0, 1, 40 }, 2) && InView((Vector3){ 25, 1, 40 }, 2) && InView((Vector3){ 0, 1, -5 }, 2) && !InView((Vector3){ 0, 1, -40 }, 2) &&
          !InView((Vector3){ 60, 1, -10 }, 2), "drawn: ahead, ahead to the side, close behind; not drawn: far behind, far off to the side");
    G.cam = cam;

    Peer *p = &G.peers[3];
    *p = (Peer){ .active = true };
    float worst = 0, t = 0, next = 0;
    for (int f = 0; f < 120; f++, t += 1.0f / 60.0f) {
        if (t >= next) {
            PeerMoved(p, (Vector3){ 4.0f * t, 0, 0 });
            next += 0.1f;
        }
        UpdatePeers(1.0f / 60.0f);
        if (t > 1.0f) worst = fmaxf(worst, fabsf(p->shown.x - 4.0f * t));
    }
    Check(worst < 0.3f, "another player walking at 4 m/s is shown within %.2f m of where they are", worst);
    *p = (Peer){ 0 };
}

// Dawn sends everyone back to their posts, but not a guard still after a player who is on their feet and
// within twice a guard's bowshot (and that player stays wanted); a fallen guard does come back.
// A line of chat is tidied before it is passed on: no control characters or spaces at the ends, and cut on
// a whole letter when it is too long.
static void TestChat(void)
{
    char out[CHAT_MAX + 1], in[200];
    ChatTidy("  hello there \t ", out, sizeof(out));
    Check(strcmp(out, "hello there") == 0, "chat trimmed ('%s')", out);
    ChatTidy("a\x01" "b\nc\x7f", out, sizeof(out));
    Check(strcmp(out, "abc") == 0, "chat without control characters ('%s')", out);
    Check(ChatTidy("   ", out, sizeof(out)) == 0, "a blank line of chat is nothing");
    strcpy(in, "a");
    for (int k = 0; k < 60; k++) strcat(in, "\xc3\xa7");   // ç
    int n = ChatTidy(in, out, sizeof(out));
    Check(n == 99 && (unsigned char)out[n - 1] == 0xa7, "long chat cut on a whole letter (%d bytes)", n);
    strcpy(in, "ab");
    for (int k = 0; k < 40; k++) strcat(in, "\xe2\x82\xac");   // €
    n = ChatTidy(in, out, sizeof(out));
    Check(n == 98 && (unsigned char)out[n - 1] == 0xac, "long chat cut on a whole three-byte letter (%d bytes)", n);
}

static void TestDawn(void)
{
    G.self = G.actor = 0;
    RespawnPeople();
    PlaceAt(3, 4, 0);
    int g[3], n = 0;
    for (int i = 0; i < G.villagerCount && n < 3; i++)
        if (G.villagers[i].kind == NPC_GUARD) g[n++] = i;
    if (n < 3) {
        Check(false, "three guards");
        return;
    }
    Vitals *fight = &G.villagers[g[0]].vit, *fallen = &G.villagers[g[1]].vit, *far = &G.villagers[g[2]].vit;
    *fight = (Vitals){ .override = true, .hostile = 60, .target = 0, .at = { 20, 0, 4 } };
    *fallen = (Vitals){ .dead = true, .target = 0 };
    *far = (Vitals){ .override = true, .hostile = 60, .target = 0, .at = { 3 + 120, 0, 4 } };
    G.peers[0].wanted = 100;
    DawnPeople();
    Check(fight->override && fight->hostile > 0 && fight->at.x == 20 && !fallen->dead && !far->override && G.peers[0].wanted > 0,
          "at dawn the guard still fighting fights on (%d), the fallen one is back (%d), the one 120 m off goes home (%d); still wanted (%.0f)",
          fight->override, !fallen->dead, !far->override, G.peers[0].wanted);
    RespawnPeople();
}

bool StepTowardForTest(Vitals *v, Vector3 goal, float speed, float dt);

// Whether something solid stands within 0.3 m of (x, z) for someone at height y.
static bool BlockedHere(float x, float z, float y)
{
    int n;
    const int *near = BoxesNear(x - 0.3f, z - 0.3f, x + 0.3f, z + 0.3f, &n);
    for (int k = 0; k < n; k++) {
        const Box *b = &G.boxes[near[k]];
        if (IsBlocking(b, y) && fabsf(x - b->pos.x) <= b->size.x / 2 + 0.3f && fabsf(z - b->pos.z) <= b->size.z / 2 + 0.3f) return true;
    }
    return false;
}

// The open ground nearest p (within 3 m): where someone could stand to set off from.
static Vector3 OpenNear(Vector3 p)
{
    for (float r = 0; r <= 3.0f; r += 0.5f)
        for (int a = 0; a < 12; a++) {
            float x = p.x + cosf((float)a * PI / 6) * r, z = p.z + sinf((float)a * PI / 6) * r;
            if (!SolidAt(x, z, 0.35f) && !InWater(x, z)) return (Vector3){ x, GroundHeight(x, z, TerrainHeight(x, z) + 0.3f), z };
            if (r == 0) break;
        }
    return p;
}

// Someone shut in a U of walls with the one they want behind its closed end walks out of the open end and
// round, instead of pressing into the wall that is in the straight line; a way is found in good time.
static void TestPaths(void)
{
    const float cx = 200, cz = -150;
    int first = G.boxCount;
    AddBoxOn(cx - 5, cz, 0.6f, 3, 10, COL_WALL, true);
    AddBoxOn(cx + 5, cz, 0.6f, 3, 10, COL_WALL, true);
    AddBoxOn(cx, cz + 5, 10.6f, 3, 0.6f, COL_WALL, true);
    Vitals v = { 0 };
    v.at = (Vector3){ cx, TerrainHeight(cx, cz), cz };
    Vector3 goal = { cx, TerrainHeight(cx, cz + 15), cz + 15 };
    bool there = false;
    float t = 0;
    for (; t < 40 && !there; t += 0.05f) {
        PathNewFrame();
        there = StepTowardForTest(&v, goal, 3.0f, 0.05f);
    }
    Check(there, "out of a U of walls and round to the far side of its closed end in %.0f s (now %.1f m away)", t, XZDist(v.at, goal));

    PathNewFrame();
    Vector3 out[PATH_MAX];

    double t0 = GetTime();
    int n = FindPath((Vector3){ cx, 0, cz }, (Vector3){ cx + 300, 0, cz + 300 }, out, PATH_MAX);
    double ms = (GetTime() - t0) * 1000.0;

    Check(n > 0 && ms < 40.0, "the longest search takes %.1f ms and still points the way (%d corners)", ms, n);
    G.boxCount = first;

    // Up stairs from the street, as anyone after someone up there goes: every house's onto its roof (but
    // where a room on the roof stands at their head), and each gate tower's to its roof.
    Vector3 foot, head;
    int stairs = HouseStairs(-1, &foot, &head), up = 0, tried = 0;
    for (int k = 0; k < stairs; k++) {
        HouseStairs(k, &foot, &head);
        if (BlockedHere(head.x, head.z, head.y)) continue;
        Vitals w = { 0 };
        w.at = OpenNear(foot);
        bool top = false;
        for (float s = 0; s < 30 && !top; s += 0.05f) {
            PathNewFrame();
            top = StepTowardForTest(&w, head, 3.0f, 0.05f) && fabsf(w.at.y - head.y) < 0.3f;
        }
        up += top;
        tried++;
        if (!top) printf("  stairs %d: from (%.1f, %.1f) to (%.1f, %.1f, %.1f), stopped at (%.1f, %.1f, %.1f)\n", k, foot.x, foot.z, head.x, head.y, head.z, w.at.x, w.at.y, w.at.z);
    }
    Check(tried > 40 && up == tried, "up a house's stairs onto its roof: %d of %d", up, tried);
    // Every house is roofed (none open to fall into); the awnings and roof shades are stood on, walked
    // under and in no one's way on the ground.
    int roofed = 0, overs = 0, good = 0;
    for (int k = 0; k < RoofCount(); k++) {
        Vector3 r = RoofSpot(k);
        roofed += GroundHeight(r.x, r.z, r.y + 0.2f) >= r.y - 0.01f;
    }
    Check(RoofCount() > 150 && roofed == RoofCount(), "every house in the city has a roof to stand on (%d of %d)", roofed, RoofCount());
    for (int i = 0; i < G.boxCount; i++) {
        const Box *b = &G.boxes[i];
        if (!b->over) continue;
        float top = b->pos.y + b->size.y / 2, bottom = b->pos.y - b->size.y / 2, under = GroundHeight(b->pos.x, b->pos.z, bottom - 0.5f);
        overs++;
        bool street = under < TerrainHeight(b->pos.x, b->pos.z) + 0.1f;   // an awning (a shade stands on its roof)
        good += b->solid && GroundHeight(b->pos.x, b->pos.z, top + 0.2f) >= top - 0.01f && bottom - under > 2.1f && (!street || !SolidAt(b->pos.x, b->pos.z, 0.5f));
    }
    Check(overs > 40 && good == overs, "awnings and roof shades: %d, stood on, walked under, no obstacle below (%d)", overs, good);
    int towers = 0;
    for (int k = 0; k < GateTowerCount(); k++) {
        float face;
        Vector3 c, t, nn, roof = GateTowerPost(k, 0, &face);
        GateTowerFrame(k, &c, &t, &nn);
        Vitals w = { 0 };
        w.at = OpenNear((Vector3){ c.x + nn.x * 6.0f, 0, c.z + nn.z * 6.0f });   // in the street before its door
        bool top = false;
        for (float s = 0; s < 90 && !top; s += 0.05f) {
            PathNewFrame();
            top = StepTowardForTest(&w, roof, 3.0f, 0.05f) && fabsf(w.at.y - roof.y) < 0.4f;
        }
        towers += top;
        if (!top) printf("  tower %d: to (%.1f, %.1f, %.1f), stopped at (%.1f, %.1f, %.1f)\n", k, roof.x, roof.y, roof.z, w.at.x, w.at.y, w.at.z);
    }
    Check(towers == GateTowerCount(), "in at a gate tower's door and up its stairs to the roof: %d of %d", towers, GateTowerCount());
}

// The alehouse by the potters' quarter: townsfolk sit talking at its tables; weapons go away at the door
// and come back on the way out.
// The dock's fisherman walks out along the deck and stands on it at his spot, not on the river bed below.
static void TestDockFisher(void)
{
    float hour = G.hour, lowest = 1e9f;
    const Worker *w = NULL;
    for (int i = 0; i < G.workerCount; i++)
        if (G.workers[i].job == JOB_DOCK) w = &G.workers[i];
    if (!w) {
        Check(false, "a fisherman on the dock");
        return;
    }
    for (float h = 6.0f; h <= 12.0f; h += 0.05f) {   // the walk out in the morning, then the day at the spot
        G.hour = h;
        Vector3 p = WorkerScriptPos(w);
        if (p.x < -127.5f) lowest = fminf(lowest, p.y);
    }
    G.hour = hour;
    Check(lowest > 0.25f, "the dock's fisherman stays on the deck (lowest %.2f m)", lowest);
}

// The games at the alehouse: the throws come as often as they should; Ur's rosettes, takes, the safe
// square and the exact throw off; fifty-eight holes' lines; the townsman plays well; a game sat down to,
// played and won gains experience; getting up frees the seat; the alehouse keeps out blows from outside,
// and someone after you comes up its stairs.
static void TestBoards(void)
{
    Board b;
    int counts[13] = { 0 };
    memset(&b, 0, sizeof(b));
    b.kind = BG_UR;
    for (int k = 0; k < 18000; k++) {
        BoardThrow(&b);
        counts[b.roll]++;
    }
    bool fair = counts[0] == 0 && b.dice[1] == 0;
    for (int k = 1; k <= 6; k++) fair = fair && fabsf((float)counts[k] - 3000.0f) < 300.0f;
    Check(fair, "Ur's die: 1-6 alike (%d %d %d %d %d %d)", counts[1], counts[2], counts[3], counts[4], counts[5], counts[6]);
    memset(counts, 0, sizeof(counts));
    b.kind = BG_HOLES;
    bool sums = true;
    for (int k = 0; k < 36000; k++) {
        BoardThrow(&b);
        counts[b.roll]++;
        sums = sums && b.dice[0] >= 1 && b.dice[0] <= 6 && b.dice[1] >= 1 && b.dice[1] <= 6 && b.roll == b.dice[0] + b.dice[1];
    }
    Check(sums && fabsf((float)counts[7] - 6000.0f) < 500.0f && fabsf((float)counts[2] - 1000.0f) < 250.0f,
          "fifty-eight holes: two dice 1-6 added (7 in %d of 36000, 2 in %d)", counts[7], counts[2]);

    int moves[8];
    memset(&b, 0, sizeof(b));
    b.kind = BG_UR;
    b.roll = 2;
    int n = BoardMoves(&b, 0, moves);
    Check(n == 1 && BoardTarget(&b, 0, moves[0]) == 2, "a fresh board: one piece to bring on, to square 2");
    b.pos[0][0] = 1;
    b.roll = 3;
    BoardMove(&b, 0);
    Check(b.pos[0][0] == 4 && b.turn == 0, "landing on a rosette: another throw");
    b.pos[0][0] = 6;
    b.pos[1][0] = 9;
    b.roll = 3;
    BoardMove(&b, 0);
    Check(b.pos[0][0] == 9 && b.pos[1][0] == 0 && b.turn == 1, "landing on the other's piece in the middle row sends it back; the turn passes");
    b.turn = 0;
    b.pos[1][0] = 8;
    b.pos[0][0] = 6;
    b.roll = 2;
    Check(BoardTarget(&b, 0, 0) < 0, "the middle rosette keeps a piece safe");
    b.pos[0][0] = 13;
    b.roll = 6;
    int over = BoardTarget(&b, 0, 0);
    b.roll = 2;
    Check(over == 15 && BoardTarget(&b, 0, 0) == 15, "off the board with any throw that reaches past the end");
    b.pos[0][0] = 3;
    b.pos[0][1] = 5;
    Check(BoardTarget(&b, 0, 0) < 0, "no landing on one's own piece");
    for (int k = 0; k < UR_PIECES; k++) b.pos[0][k] = 15;
    b.pos[0][6] = 14;
    b.roll = 1;
    b.winner = -1;
    BoardMove(&b, 6);
    Check(b.winner == 0, "the last piece off wins");

    memset(&b, 0, sizeof(b));
    b.kind = BG_HOLES;
    b.winner = -1;
    b.pos[0][0] = 4;
    b.pos[0][1] = 14;
    b.roll = 2;
    int up = BoardTarget(&b, 0, 0);
    b.roll = 6;
    int down = BoardTarget(&b, 0, 1);
    b.pos[0][2] = 27;
    b.roll = 9;
    Check(up == 20 && down == 6 && BoardTarget(&b, 0, 2) == 30, "fifty-eight holes: the line from 6 goes up to 20, from 20 down to 6; past the top is home");

    // The townsman's play against a player moving at random.
    for (int kind = BG_UR; kind <= BG_HOLES; kind++) {
        int wins = 0;
        for (int g = 0; g < 200; g++) {
            memset(&b, 0, sizeof(b));
            b.kind = (unsigned char)kind;
            b.winner = -1;
            b.roll = -1;
            b.turn = (unsigned char)(g & 1);
            for (int t = 0; t < 4000 && b.winner < 0; t++) {
                BoardThrow(&b);
                int m = BoardMoves(&b, b.turn, moves);
                if (m == 0) {
                    b.roll = -1;
                    b.turn = (unsigned char)(1 - b.turn);
                    continue;
                }
                BoardMove(&b, b.turn == 0 ? BoardBest(&b) : moves[GetRandomValue(0, m - 1)]);
            }
            wins += b.winner == 0;
        }
        Check(wins > (kind == BG_UR ? 130 : 110), "%s: the townsman beats random play in %d of 200", kind == BG_UR ? "Ur" : "Fifty-eight holes", wins);
    }

    // At the table: sit, a townsman across, play it out, win, gain experience; get up and the seat is free.
    NetRole role = G.role;
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    BoardsInit();
    G.player.pos = BoardSeat(0, 0, NULL);
    SyncSelf();
    int side = -1;
    bool sat = BoardRequest(0, 0, BA_SIT, 0, &side) && side == 0 && BoardRequest(0, 0, BA_NPC, 0, &side);
    Check(sat && BoardAt(0)->seat[1] == SEAT_NPC, "sat down to the Royal Game of Ur, a townsman across");
    long xp = AccountXp();
    int won = 0, played = 0;
    for (int game = 0; game < 6 && !won; game++) {
        for (int t = 0; t < 20000 && BoardAt(0)->winner < 0; t++) {
            Board *x = BoardAt(0);
            if (x->turn == 0 && x->roll < 0) BoardRequest(0, 0, BA_THROW, 0, &side);
            else if (x->turn == 0 && BoardMoves(x, 0, moves) > 0) BoardRequest(0, 0, BA_MOVE, BoardBest(x), &side);
            SyncSelf();
            BoardsUpdate(0.25f);
        }
        played++;
        won = BoardAt(0)->winner == 0;
        for (int t = 0; t < 60 && BoardAt(0)->winner >= 0; t++) BoardsUpdate(0.25f);
    }
    Check(won && AccountXp() == xp + 10, "a game won against the townsman (in %d): +10 experience (%ld)", played, AccountXp() - xp);
    G.player.pos = (Vector3){ G.player.pos.x + 3.0f, G.player.pos.y, G.player.pos.z };
    SyncSelf();
    BoardsUpdate(0.1f);
    Check(BoardOf(0) < 0 && BoardAt(0)->seat[1] == SEAT_NONE, "up and away from the table: the seat is free, the townsman goes back to his ale");
    G.role = role;

    // In the alehouse no one is hurt from outside; and those after someone come up its stairs.
    Vector3 in = BoardSeat(1, 0, NULL), out = { in.x, 0, in.z + 12.0f };
    G.player.pos = in;
    SyncSelf();
    float h0 = G.health;
    HurtSlotFrom(G.self, 10.0f, BY_WOLF, &out);
    float outside = h0 - G.health;
    Vector3 near = { in.x + 1.0f, in.y, in.z };
    HurtSlotFrom(G.self, 10.0f, BY_WOLF, &near);
    Check(outside == 0 && G.health < h0, "inside the alehouse nothing from outside hurts (%.0f), from inside it does", outside);
    G.health = HEALTH_MAX;
    Vector3 up2 = BoardSeat(2, 0, NULL), door = { -71.0f, 0, 24.5f };   // before the door, on the street
    Vitals w = { 0 };
    w.at = (Vector3){ door.x, TerrainHeight(door.x, door.z), door.z };
    bool there = false;
    for (float s = 0; s < 40 && !there; s += 0.05f) {
        PathNewFrame();
        there = StepTowardForTest(&w, up2, 3.0f, 0.05f) && fabsf(w.at.y - up2.y) < 0.4f;
    }
    if (!there) {
        Vector3 o[PATH_MAX];
        PathNewFrame();
        int m = FindPath((Vector3){ door.x, TerrainHeight(door.x, door.z), door.z }, up2, o, PATH_MAX);
        printf("    stopped at (%.1f %.1f %.1f); path %d:", w.at.x, w.at.y, w.at.z, m);
        for (int q = 0; q < m; q++) printf(" (%.1f %.1f %.1f)", o[q].x, o[q].y, o[q].z);
        printf("\n");
    }
    Check(there && InAlehouse(w.at), "from the street in at the door and up the alehouse's stairs to the table above (%.1f m up)", w.at.y);
    SetParty(true);
    Check(!BoardsOn(), "no board games in a party (nor a battle royale)");
    SetParty(false);
}

// Cats and dogs: where they live, that they keep to free ground near home, that the player cannot walk
// through them, feeding (fish for a cat, roast meat for a dog) and following; none in a party.
static void TestPets(void)
{
    NetRole role = G.role;
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    PetsInit();
    int cats = 0, dogs = 0, city = 0, fishers = 0, temple = 0, villages = 0;
    bool free = true;
    for (int i = 0; i < PetCount(); i++) {
        Vector3 p = PetPos(i);
        if (PetIsDog(i)) dogs++;
        else cats++;
        int v = VillageAt(p);
        if (!PetIsDog(i) && v < 0) city++;
        if (!PetIsDog(i) && v == VIL_FISHERS) fishers++;
        if (PetIsDog(i) && v >= 0) villages++;
        if (PetIsDog(i) && fabsf(p.x) < 10 && p.z < 0 && p.z > -12) temple++;
        if (InWater(p.x, p.z) || SolidAt(p.x, p.z, 0.3f)) {
            free = false;
            printf("    pet %d at (%.1f %.1f) is in water or a wall\n", i, p.x, p.z);
        }
    }
    Check(cats == 8 && dogs == 7 && city == 5 && fishers == 3 && villages == 5 && temple == 2 && free,
          "%d cats (%d in the city, %d at the fishers'), %d dogs (%d in the villages, %d by the temple gate), all on free ground",
          cats, city, fishers, dogs, villages, temple);

    // A while of wandering, each watched in turn (out of sight they keep still): never in a wall or the water.
    bool kept = true;
    for (int i = 0; i < PetCount(); i++) {
        float range;
        Vector3 home = PetHomeAt(i, &range);
        G.cam.position = (Vector3){ home.x, home.y + 3, home.z + 4 };
        for (int t = 0; t < 1200; t++) {
            PathNewFrame();
            UpdatePets(0.05f);
            Vector3 p = PetPos(i);
            if (InWater(p.x, p.z) || SolidAt(p.x, p.z, 0.15f) || XZDist(p, home) > range + 3.0f) {
                kept = false;
                printf("    pet %d strayed to (%.1f %.1f %.1f) from (%.1f %.1f)\n", i, p.x, p.y, p.z, home.x, home.z);
                break;
            }
        }
    }
    Check(kept, "a minute of wandering each: near home, out of walls and water");

    // Solid: the player is pushed out of a cat.
    Vector3 c = PetPos(0);
    G.player.pos = c;
    Vector2 q = PushOutBodies((Vector2){ c.x, c.z }, 0.35f, OWNER_PLAYER + G.self);
    Check(Vector2Distance(q, (Vector2){ c.x, c.z }) > 0.3f, "no one walks through a cat (pushed %.2f m)", Vector2Distance(q, (Vector2){ c.x, c.z }));

    // Fed: a cat with a fish, a dog with roast meat; then it follows.
    int cat = 0, dog = -1;
    for (int i = 0; i < PetCount() && dog < 0; i++)
        if (PetIsDog(i) && VillageAt(PetPos(i)) < 0) dog = i;
    PlaceAt(c.x + 1.0f, c.z, 0);
    SyncSelf();
    while (BagCount(IT_FISH) > 0) BagRemove(IT_FISH, BagCount(IT_FISH));
    FindTarget(true);
    bool asked = G.target.kind == TGT_PET && G.target.index == cat && !G.okE;
    BagAdd(IT_FISH, 2);
    FindTarget(true);
    bool offered = G.target.kind == TGT_PET && G.okE;
    Interact(false);
    Check(asked && offered && BagCount(IT_FISH) == 1 && PetFriend(cat) == G.self && PetEating(cat),
          "a cat wants a fish; given one it eats (fish left %d, friend %d)", BagCount(IT_FISH), PetFriend(cat));
    // 7 m off in the open: a way with nothing solid or wet on the straight line from the cat (a wall in
    // between made this depend on where the cat had wandered).
    Vector3 away = { c.x + 7.0f, 0, c.z };
    for (int k = 0; k < 8; k++) {
        float a = (float)k * PI / 4.0f, dx = cosf(a), dz = sinf(a);
        bool clear = true;
        for (float t = 0.5f; t <= 7.0f && clear; t += 0.4f)
            clear = !SolidAt(c.x + dx * t, c.z + dz * t, 0.35f) && !InWater(c.x + dx * t, c.z + dz * t);
        if (clear) {
            away = (Vector3){ c.x + dx * 7.0f, 0, c.z + dz * 7.0f };
            break;
        }
    }
    PlaceAt(away.x, away.z, 0);
    SyncSelf();
    G.cam.position = (Vector3){ away.x, away.y + 3, away.z + 4 };
    float d0 = XZDist(PetPos(cat), G.player.pos);
    for (int t = 0; t < 400; t++) {
        PathNewFrame();
        UpdatePets(0.05f);
    }
    float d1 = XZDist(PetPos(cat), G.player.pos);
    Check(d1 < 3.5f && d1 < d0, "fed, it follows: from %.1f m to %.1f m", d0, d1);
    if (dog >= 0) {
        Vector3 dp = PetPos(dog);
        PlaceAt(dp.x + 1.0f, dp.z, 0);
        SyncSelf();
        while (BagCount(IT_ROAST) > 0) BagRemove(IT_ROAST, BagCount(IT_ROAST));
        BagAdd(IT_FISH, 1);
        FindTarget(true);
        bool noFish = G.target.kind == TGT_PET && G.target.index == dog && !G.okE;
        BagAdd(IT_ROAST, 1);
        FindTarget(true);
        Interact(false);
        Check(noFish && BagCount(IT_ROAST) == 0 && PetFriend(dog) == G.self, "the temple's dog takes no fish, but roast meat (friend %d)", PetFriend(dog));
    }
    G.role = role;
    SetParty(true);
    PetsInit();
    Check(PetCount() == 0, "no cats or dogs in a party (nor a battle royale): %d", PetCount());
    SetParty(false);
    PetsInit();
}

static void TestAlehouse(void)
{
    int talkers = 0;
    for (int i = 0; i < G.villagerCount; i++) talkers += G.villagers[i].talks && InAlehouse(VillagerPos(&G.villagers[i]));
    Check(talkers == 10, "%d townsfolk sit talking in the alehouse, two of them upstairs", talkers);
    G.self = G.actor = 0;
    PlaceAt(-60, 26, 0);
    UpdatePlayer(0.02f, false);
    SetEquip(EQ_MELEE);
    PlaceAt(-69, 17.5f, 0);
    UpdatePlayer(0.02f, false);
    bool off = G.equip == EQ_NONE;
    SetEquip(EQ_BOW);
    bool refused = G.equip == EQ_NONE;
    PlaceAt(-60, 26, 0);
    UpdatePlayer(0.02f, false);
    Check(InAlehouse((Vector3){ -69, 0, 17.5f }) && off && refused && G.equip == EQ_MELEE,
          "in the alehouse weapons are put away and cannot be taken up; outside the sword is back (%d %d %d)", off, refused, G.equip);
    SetEquip(EQ_BOW);
}

// Coveys of partridges live in the woods; walk up to one and it bursts up and away, and it is game.
static void TestPartridges(void)
{
    int n = 0;
    Animal *bird = NULL;
    for (int i = 0; i < G.animalCount; i++)
        if (G.animals[i].active && G.animals[i].type == AN_PARTRIDGE) {
            n++;
            if (!bird) bird = &G.animals[i];
        }
    Check(n == 12 && CarcassItem(AN_PARTRIDGE) == IT_PARTRIDGE, "%d partridges in the woods, game to carry home", n);
    if (!bird) return;
    Calm(bird);
    PlaceAt(bird->pos.x + 5, bird->pos.z, 0);
    G.player.moving = G.player.running = true;
    float top = 0;
    for (int k = 0; k < 60; k++) {
        Wild(0.05f);
        top = fmaxf(top, bird->pos.y - TerrainHeight(bird->pos.x, bird->pos.z));
    }
    Check(top > 1.0f, "a partridge flushed from 5 m flies up (%.1f m) (state %d)", top, bird->state);
    G.player.moving = G.player.running = false;
    Calm(bird);
}

static void TestTorch(void)
{
    G.self = G.actor = 0;
    PlaceAt(3, 4, 0);
    SetEquip(EQ_NONE);
    G.night = G.torchGlow = 1.0f;
    G.torchOn = true;
    G.torchHeld = false;
    G.torchT = 0;
    UpdatePlayer(0.5f, false);
    bool early = G.torchHeld;
    UpdatePlayer(0.6f, false);
    Check(!early && G.torchHeld, "torch: in hand after a second, not before (%d then %d)", early, G.torchHeld);
    SyncSelf();
    Check((G.peers[0].flags & PF_TORCH) != 0, "torch: other players are told it burns");
    float daylight = G.daylight;
    G.daylight = 0;
    UpdateLights();
    G.daylight = daylight;
    Check(G.dynCount >= 1, "torch: it lights the way (%d lights)", G.dynCount);
    SetEquip(EQ_MELEE);
    bool down = !G.torchHeld;
    UpdatePlayer(1.05f, false);
    Check(down && G.torchHeld, "torch: down while the sword is drawn, back a second later");
    G.torchOn = false;
    UpdatePlayer(0.5f, false);
    bool still = G.torchHeld;
    UpdatePlayer(0.6f, false);
    Check(still && !G.torchHeld, "torch: put away takes a second too");
    G.night = G.torchGlow = 0;
    G.torchOn = true;
    G.torchHeld = true;
    Check(!TorchBurning(), "torch: by day it does not burn");
    // Lit from five in the evening, brighter as the dusk deepens.
    float hour = G.hour;
    daylight = G.daylight;
    G.daylight = 0.9f;
    G.hour = 16.5f;
    UpdateLights();
    bool afternoon = TorchBurning();
    G.hour = 17.2f;
    UpdateLights();
    float evening = G.torchGlow;
    G.hour = 19.5f;
    UpdateLights();
    Check(!afternoon && TorchBurning() && evening >= 0.15f && G.torchGlow > evening + 0.3f,
          "torch: lit from the evening (%.2f at 17:12), brighter at dusk (%.2f at 19:30)", evening, G.torchGlow);
    G.hour = hour;
    G.daylight = daylight;
    UpdateLights();
    Look w = PlayerLook(1, PackStyle(HAIR_BUN, BEARD_LONG, DRESS_ROBE, JEWEL_GOLD) | STYLE_WOMAN, 0);
    Look m = PlayerLook(1, PackStyle(HAIR_BUN, BEARD_LONG, DRESS_ROBE, JEWEL_GOLD), 0);
    Check(w.woman && w.beard == BEARD_NONE && !m.woman && m.beard == BEARD_LONG, "body: a woman's body (no beard) and a man's from the same choices");
    // The bow is drawn at once: the torch leaves the hand that moment and comes back a second after.
    G.night = G.torchGlow = 1.0f;
    SetEquip(EQ_BOW);
    G.torchHeld = true;
    G.player.aiming = true;
    UpdatePlayer(0.02f, false);
    bool dropped = !G.torchHeld;
    UpdatePlayer(0.5f, false);
    early = G.torchHeld;
    UpdatePlayer(0.6f, false);
    Check(dropped && !early && G.torchHeld, "torch: dropped the moment the bow is drawn, back a second after (%d %d %d)", dropped, early, G.torchHeld);
    G.night = G.torchGlow = 0;
    G.torchHeld = false;
}

// The law: the city's guards keep the peace inside the canals only; a village stands together for two
// minutes; caravan and city guards do not chase far from their posts.
static void TestLaw(void)
{
    G.self = G.actor = 0;
    G.health = HEALTH_MAX;
    RespawnPeople();

    // In the city, by the temple gate's guards.
    int t = VillagerWhere(NPC_CIVILIAN, Anywhere);
    Stand(t, 3, 2);
    PlaceAt(3, 4, 0);
    CollectFighters();
    DamagePerson(FighterByOwner(OWNER_VILLAGER + t), 5);
    Check(G.peers[0].wanted > 0, "striking a townsman by the temple gate: wanted by the guards (\"%s\")", G.msg);
    RunCombat(3);
    int chasing = 0;
    for (int i = 0; i < G.villagerCount; i++)
        chasing += G.villagers[i].kind == NPC_GUARD && G.villagers[i].vit.hostile > 0 && G.villagers[i].vit.target == 0 && G.villagers[i].vit.override;
    Check(chasing >= 2, "%d guards come for you", chasing);

    // The guards will not follow past the canals.
    PlaceAt(0, 97, 0);
    G.peers[0].wanted = 100;
    G.health = HEALTH_MAX;
    RunCombat(25);
    bool kept = true;
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].kind == NPC_GUARD && G.villagers[i].vit.override && !InCityLands(G.villagers[i].vit.at.x, G.villagers[i].vit.at.z)) kept = false;
    Check(kept && G.health == HEALTH_MAX, "wanted but past the south canal: the guards stay in the city's lands");
    RespawnPeople();

    // Out on the east road no one tells the city.
    int tr = VillagerWhere(NPC_TRAVELLER, FarEast);
    if (tr < 0) { Check(false, "no traveller out east"); return; }
    Vector3 tp = VillagerPos(&G.villagers[tr]);
    Stand(tr, tp.x, tp.z);
    PlaceAt(tp.x + 1.5f, tp.z, 0);
    CollectFighters();
    DamagePerson(FighterByOwner(OWNER_VILLAGER + tr), 5);
    RunCombat(1);
    int guards = 0;
    for (int i = 0; i < G.villagerCount; i++) guards += G.villagers[i].kind == NPC_GUARD && G.villagers[i].vit.hostile > 0;
    Check(G.peers[0].wanted <= 0 && guards == 0, "striking a traveller out east: not wanted, no guard stirs (\"%s\")", G.msg);
    RespawnPeople();

    // A village stands together, for two minutes.
    int vv = VillagerWhere(NPC_VILLAGER, AtHunters);
    if (vv < 0) { Check(false, "no villager in the hunters' village"); return; }
    Vector3 vp = VillagerPos(&G.villagers[vv]);
    PlaceAt(vp.x + 1.2f, vp.z, 0);
    CollectFighters();
    DamagePerson(FighterByOwner(OWNER_VILLAGER + vv), 5);
    int roused = 0, folk = 0;
    for (int i = 0; i < G.villagerCount; i++) {
        if (G.villagers[i].kind != NPC_VILLAGER || VillageAt(VillagerLanePos(&G.villagers[i])) != VIL_HUNTERS) continue;
        folk++;
        roused += G.villagers[i].vit.hostile > 100 && G.villagers[i].vit.target == 0;
    }
    Check(roused == folk && folk >= 3 && G.peers[0].wanted <= 0, "the whole hunters' village turns on you: %d of %d, not wanted in the city (\"%s\")", roused, folk, G.msg);
    float taken = 0;
    for (int k = 0; k < 20; k++) {
        G.health = HEALTH_MAX;
        RunCombat(0.5f);
        taken += HEALTH_MAX - G.health;
    }
    Check(taken > 0, "the villagers fight you (%.0f damage in 10 s)", taken);
    PlaceAt(vp.x + 200, vp.z, 0);
    RunCombat(115);
    int still = 0;
    for (int i = 0; i < G.villagerCount; i++) still += G.villagers[i].kind == NPC_VILLAGER && G.villagers[i].vit.hostile > 0;
    Check(still == 0, "two minutes on, the village calms down (%d still angry)", still);
    G.health = HEALTH_MAX;
    RespawnPeople();

    // Caravan guards keep by their caravan.
    UpdateCaravans(0.0f);
    for (int k = 0; k < 400; k++) UpdateCaravans(0.05f);
    int c = -1;
    for (int k = 0; k < MAX_CARAVANS && c < 0; k++)
        if (G.caravans[k].state != CV_AWAY) c = k;
    if (c < 0) { Check(false, "no caravan on the road"); return; }
    Vector3 home;
    float face;
    CaravanMemberScript(c, 3, &home, &face);
    CollectFighters();
    Vitals *gv = &G.caravans[c].vit[1];
    gv->hostile = 60;
    gv->target = 0;
    PlaceAt(home.x + 5, home.z, 0);
    RunCombat(2);
    Check(gv->override && XZDist(gv->at, home) > 1.0f, "a caravan guard goes for you");
    PlaceAt(home.x + 45, home.z, 0);
    RunCombat(12);
    Check(XZDist(gv->at, home) < 15.0f || !gv->override, "you run off: it stays by its caravan (%.1f m from its place)", XZDist(gv->at, home));
    RespawnPeople();
    G.health = HEALTH_MAX;
}

// Brought down: the day's gains not put away at home are lost, what the player woke with is kept,
// and the message says who did it.
static void TestDeathLosses(void)
{
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    for (int i = 0; i < BAG_MAX; i++) G.bag[i] = (Slot){ IT_NONE, 0 };
    BagAdd(IT_DATES, 3);
    G.safeDay = 0;
    TrackGoods();
    BagAdd(IT_DATES, 2);
    BagAdd(IT_COPPER, 2);
    TrackGoods();
    for (int i = 0; i < BAG_MAX; i++)
        if (G.bag[i].item == IT_COPPER) MoveStack(&G.bag[i], G.store, STORE_SLOTS);
    TrackGoods();
    BagAdd(IT_COPPER, 1);
    int storedCopper = SlotsCount(G.store, STORE_SLOTS, IT_COPPER), wood = 0;
    for (int i = 0; i < STORE_SLOTS; i++)
        if (G.store[i].item == IT_WOOD) {
            int moved = MoveStack(&G.store[i], G.bag, G.bagSlots);
            G.safe[IT_WOOD] += moved;
            wood += moved;
        }
    TrackGoods();
    G.sleeping = false;
    G.health = 5;
    HurtPlayer(50, BY_VILLAGERS);
    Check(BagCount(IT_DATES) == 3 && BagCount(IT_COPPER) == 0 && BagCount(IT_WOOD) == wood && wood > 0 &&
          SlotsCount(G.store, STORE_SLOTS, IT_COPPER) == storedCopper,
          "brought down: today's 2 dates and 1 copper lost, the morning's 3 dates, stored copper and wood from storage kept (\"%s\")", G.msg);
    Check(strstr(G.msg, "villagers") != NULL && strstr(G.msg, "guards") == NULL, "the villagers did it, not the guards");
    G.sleeping = false;
    G.health = HEALTH_MAX;
}


// A townsman across water from home walks back: over a canal with a jump, round the harbor basin.
static bool WalkHome(int t, Vector3 home, Vector3 start, Vector3 watcher, float seconds, bool *jumped, float *left)
{
    Villager *v = &G.villagers[t];
    v->from = v->to = -1;
    v->speed = 0;
    v->a = v->b = home;
    v->side = 0;
    CollectFighters();
    v->vit.override = true;
    v->vit.hostile = 0;
    v->vit.at = (Vector3){ start.x, GroundHeight(start.x, start.z, 2.0f), start.z };
    PlaceAt(watcher.x, watcher.z, 0);
    *jumped = false;
    for (float s = 0; s < seconds && v->vit.override; s += 0.05f) {
        SyncSelf();
        CollectBodies();
        UpdateCombat(0.05f);
        *jumped = *jumped || v->vit.jumpDur > 0;
        if (getenv("TRACE") && fmodf(s, 2.0f) < 0.05f) printf("  t %.0f at (%.1f,%.1f)\n", s, v->vit.at.x, v->vit.at.z);
    }
    *left = v->vit.override ? XZDist(v->vit.at, home) : 0.0f;
    return !v->vit.override;
}

static void TestCanals(void)
{
    RespawnPeople();
    int t = VillagerWhere(NPC_CIVILIAN, Anywhere);
    Villager keep = G.villagers[t];
    bool jumped;
    float left;
    bool home = WalkHome(t, (Vector3){ 6, 0, 80 }, (Vector3){ 8, 0, 96 }, (Vector3){ 12, 0, 99 }, 15, &jumped, &left);
    Check(home && jumped, "a townsman south of the south canal jumps it on his way home (%s, %.1f m left)", jumped ? "jumped" : "no jump", left);
    home = WalkHome(t, (Vector3){ -54.5f, 0, -10 }, (Vector3){ -80, 0, -30 }, (Vector3){ -82, 0, -32 }, 60, &jumped, &left);
    Check(home, "one west of the harbor basin walks round it to the quay (%.1f m left)", left);
    G.villagers[t] = keep;
    RespawnPeople();
}


// The guest (slot 1) swings at the host where both stand; returns the host's health lost.
// A blow on another player takes PVP_WINDUP to land; this lets it (and anything else going on) play out.
static void Settle(float seconds)
{
    for (float t = 0; t < seconds; t += 0.05f) {
        SyncSelf();
        UpdateCombat(0.05f);
    }
}

// Both halves of a swing at once: its start (a blow at a player is set going) and its contact.
static bool WholeSwing(Vector3 chest, Vector3 fwd, int equip, int weapon)
{
    StrikeFor(chest, fwd, equip, weapon, STRIKE_START);
    return StrikeFor(chest, fwd, equip, weapon, STRIKE_CONTACT);
}

// The guest swings at the host (who is placed at hx, hz); the blow is on its way, not yet landed.
static void GuestSwing(float gx, float gz, float hx, float hz, int weapon)
{
    G.peers[1].pos = (Vector3){ gx, TerrainHeight(gx, gz), gz };
    G.peers[1].flags = (G.peers[1].flags & PF_PARRY) | PF_GROUND;
    PlaceAt(hx, hz, 0);
    SyncSelf();
    G.sleeping = false;
    G.health = HEALTH_MAX;
    Vector3 fwd = Vector3Normalize((Vector3){ hx - gx, 0, hz - gz }), chest = { gx, G.peers[1].pos.y + 1.0f, gz };
    G.actor = 1;
    WholeSwing(chest, fwd, EQ_MELEE, weapon);
    G.actor = 0;
}

static float GuestBlow(float gx, float gz, float hx, float hz, int weapon)
{
    G.peers[1].flags = PF_GROUND;
    GuestSwing(gx, gz, hx, hz, weapon);
    Settle(PVP_WINDUP + 0.3f);
    return HEALTH_MAX - G.health;
}

// Players fighting players, as the host sees it: the host's rules, the guards, parries, arrows.
// Walks the player through the points (t, n) of tower i's frame in turn; returns how high they got.
static float TowerWalk(int i, const float (*pts)[2], int n, float *endY)
{
    Vector3 c, t, nn;
    GateTowerFrame(i, &c, &t, &nn);
    float top = 0;
    for (int k = 0; k < n; k++) {
        Vector3 to = { c.x + t.x * pts[k][0] + nn.x * pts[k][1], 0, c.z + t.z * pts[k][0] + nn.z * pts[k][1] };
        for (float s = 0; s < 6.0f && XZDist(G.player.pos, to) > 0.2f; s += 0.02f) {
            PlayerStep((Vector3){ to.x - G.player.pos.x, 0, to.z - G.player.pos.z }, 0.02f);
            top = fmaxf(top, G.player.pos.y);
        }
        if (getenv("TRACE")) {
            Vector3 q = G.player.pos;
            printf("  wp %d (%.2f,%.2f) -> at t %.2f n %.2f y %.2f\n", k, pts[k][0], pts[k][1], (q.x - c.x) * t.x + (q.z - c.z) * t.z, (q.x - c.x) * nn.x + (q.z - c.z) * nn.z, q.y);
        }
    }
    for (float s = 0; s < 1.0f; s += 0.02f) PlayerStep((Vector3){ 0 }, 0.02f);
    *endY = G.player.pos.y;
    return top;
}

// The towers by the gates: in at the door, up the stairs round the walls to the roof; or off at the middle
// floor and out of its door onto the wall walk. On the roof an archer keeps watch, and shoots at someone
// the guards are after.
static void TestGateTowers(void)
{
    Check(GateTowerCount() == 10, "a tower either side of each of the five gates (%d)", GateTowerCount());
    for (int i = 0; i < GateTowerCount(); i++) {
        Vector3 c, t, n;
        GateTowerFrame(i, &c, &t, &n);
        float pts[40][2];
        int np = 0, mid = 0;
        pts[np][0] = 0, pts[np++][1] = 6.0f;
        pts[np][0] = 0, pts[np++][1] = 2.4f;
        for (int k = 0; k < 25; k++) {
            Vector3 p = GateTowerStair(i, k);
            pts[np][0] = (p.x - c.x) * t.x + (p.z - c.z) * t.z;
            pts[np++][1] = (p.x - c.x) * n.x + (p.z - c.z) * n.z;
            if (k == 15) mid = np;
        }
        pts[np][0] = 0.5f, pts[np++][1] = -0.5f;
        PlaceAt(c.x + n.x * 6.0f, c.z + n.z * 6.0f, 0);
        float endY, top = TowerWalk(i, pts, np, &endY);
        Check(endY > 9.9f && endY < 10.2f, "tower %d: in at the door and up the stairs to the roof (%.1f m up, at most %.1f)", i, endY, top);

        // Up to the middle floor and out of its door onto the wall walk.
        float walk[40][2];
        int nw = 0;
        for (int k = 0; k < mid; k++) walk[nw][0] = pts[k][0], walk[nw++][1] = pts[k][1];
        walk[nw][0] = 0.0f, walk[nw++][1] = -0.6f;
        walk[nw][0] = 2.5f, walk[nw++][1] = 0;
        walk[nw][0] = 4.4f, walk[nw++][1] = 0;
        walk[nw][0] = 5.4f, walk[nw++][1] = 0;
        PlaceAt(c.x + n.x * 6.0f, c.z + n.z * 6.0f, 0);
        TowerWalk(i, walk, nw, &endY);
        Vector3 p = G.player.pos;
        float along = (p.x - c.x) * t.x + (p.z - c.z) * t.z;
        // (Out there the wall walk can lead straight onto one of the wall's own towers, half a metre higher.)
        Check(endY > WALL_TOP - 0.15f && endY < WALL_TOP + 0.6f && along > 4.0f, "tower %d: from the middle floor out of its door onto the wall walk (%.1f m up, %.1f m out)",
              i, endY, along);
    }

    // The archer on the first tower's roof shoots at a wanted player out in front.
    int archer = -1;
    for (int i = 0; i < G.villagerCount && archer < 0; i++)
        if (G.villagers[i].perch) archer = i;
    Check(archer >= 0, "an archer posted on a tower's roof");
    if (archer < 0) return;
    Vector3 c, t, n;
    GateTowerFrame(0, &c, &t, &n);
    RespawnPeople();
    PlaceAt(c.x - n.x * 18.0f, c.z - n.z * 18.0f, 0);
    G.peers[G.self].wanted = 100;
    G.health = HEALTH_MAX;
    int shots = 0;
    for (float s = 0; s < 8.0f; s += 0.05f) {
        SyncSelf();
        CollectBodies();
        CollectFighters();
        UpdateCombat(0.05f);
        for (int k = 0; k < MAX_ARROWS; k++) shots += G.arrows[k].active && G.arrows[k].owner < 0 && G.arrows[k].life > 0 ? 0 : 0;
        UpdateArrows(0.05f);
    }
    Vector3 ap = VillagerPos(&G.villagers[archer]);
    Check(G.health < HEALTH_MAX && ap.y > 9.9f, "the archer up top shoots at the wanted player below (health %.0f) and stays up there (%.1f m)", G.health, ap.y);
    (void)shots;
    G.peers[G.self].wanted = 0;
    G.health = HEALTH_MAX;
    RespawnPeople();
    Check(HouseClimbCount() > 40, "stairs or a pile of crates up onto %d houses' roofs", HouseClimbCount());
}

// Cows and sheep are solid: walking into one leaves the player outside it.
static void TestLivestock(void)
{
    Wanderer *cow = &G.cows[0];
    G.player.pos = (Vector3){ cow->pos.x, TerrainHeight(cow->pos.x, cow->pos.z), cow->pos.z };
    Vector2 out = PushOutBodies((Vector2){ cow->pos.x, cow->pos.z }, PLAYER_RADIUS, OWNER_PLAYER + G.self);
    float d = hypotf(out.x - cow->pos.x, out.y - cow->pos.z);
    Check(d > 0.6f, "walking into a cow leaves the player outside it (%.2f m from its middle)", d);
    Wanderer *sheep = &G.flock[0];
    G.player.pos = (Vector3){ sheep->pos.x, TerrainHeight(sheep->pos.x, sheep->pos.z), sheep->pos.z };
    out = PushOutBodies((Vector2){ sheep->pos.x + 0.1f, sheep->pos.z }, PLAYER_RADIUS, OWNER_PLAYER + G.self);
    d = hypotf(out.x - sheep->pos.x, out.y - sheep->pos.z);
    Check(d > 0.4f, "and into one of the herders' sheep (%.2f m)", d);
}

static void TestPvp(void)
{
    G.role = NET_HOST;
    G.self = G.actor = 0;
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND, .equip = EQ_MELEE };
    snprintf(G.peers[1].name, NAME_LEN, "Guest");
    RespawnPeople();
    ForgetFights(0);
    ForgetFights(1);
    G.armor = ARMOR_NONE;
    G.combat = false;

    G.pvp = false;
    Check(GuestBlow(3, 6, 3, 4.5f, 2) == 0, "PvP off: the guest's blow does the host no harm");

    G.pvp = true;
    float lost = GuestBlow(3, 6, 3, 4.5f, 2);
    Check(lost > 0 && G.hurtBy == BY_PLAYER + 1, "PvP on: the guest's sword hurts the host (%.0f)", lost);
    Check(G.peers[1].wanted <= 0 && G.peers[0].wanted <= 0, "the guest started it by the temple gate: the guards stay out of it, no one is wanted");
    RunCombat(3);
    int after = 0;
    for (int i = 0; i < G.villagerCount; i++)
        after += G.villagers[i].kind == NPC_GUARD && G.villagers[i].vit.hostile > 0 && G.villagers[i].vit.target == 1;
    Check(after == 0, "no guard goes after the guest (%d)", after);
    int quiver = G.quiver = 0;
    Check(UnlimitedArrows(), "PvP: arrows never run out");
    G.pvp = false;
    Check(!UnlimitedArrows() && G.quiver == quiver, "PvP off: they do (quiver %d)", G.quiver);
    G.pvp = true;

    // The host hits back: self-defence.
    G.actor = 0;
    Vector3 hc = { 3, TerrainHeight(3, 4.5f) + 1.0f, 4.5f };
    WholeSwing(hc, (Vector3){ 0, 0, 1 }, EQ_MELEE, 0);
    Settle(PVP_WINDUP + 0.3f);
    Check(G.peers[0].wanted <= 0, "the host hits back: no crime");

    // A parry turns the blow aside.
    G.equip = EQ_MELEE;
    G.parryT = 1.0f;
    G.player.facing = 0.0f;   // facing +z, toward the guest
    float parried = GuestBlow(3, 6, 3, 4.5f, 2);
    G.player.facing = 0.0f;
    G.parryT = 0;
    Check(parried == 0, "a raised sword turns the guest's blow aside");

    // An arrow from the guest.
    G.health = HEALTH_MAX;
    PlaceAt(3, 4.5f, 0);
    SyncSelf();
    G.peers[1].pos = (Vector3){ 3, TerrainHeight(3, 16), 16 };
    Vector3 from = { 3, G.peers[1].pos.y + 1.5f, 15.3f }, to = { 3, G.player.pos.y + 1.1f, 4.5f };
    ShootFor(1, from, Vector3Scale(Vector3Normalize(Vector3Subtract(to, from)), 50.0f), 30);
    for (int k = 0; k < 100; k++) { SyncSelf(); UpdateArrows(0.01f); }
    Check(G.health < HEALTH_MAX, "the guest's arrow strikes the host (health %.0f)", G.health);

    // Brought down by a player: the message says by whom.
    RespawnPeople();
    GuestBlow(200, 1.5f, 200, 0, 2);
    G.health = 3;
    G.sleeping = false;
    G.actor = 1;
    WholeSwing((Vector3){ 200, TerrainHeight(200, 1.5f) + 1.0f, 1.5f }, (Vector3){ 0, 0, -1 }, EQ_MELEE, 2);
    G.actor = 0;
    Settle(PVP_WINDUP + 0.3f);
    Check(strstr(G.msg, "Guest beat you down") != NULL, "brought down by the guest: \"%s\"", G.msg);
    Check(G.peers[1].kills == 1 && G.peers[0].deaths == 1 && G.peers[0].kills == 0, "a kill for the guest, a death for the host: %s / %s",
          KillDeath(1), KillDeath(0));

    // The war mace cannot parry, but hits twice as hard as before (60).
    RespawnPeople();
    G.sleeping = false;
    G.equip = EQ_MACE;
    G.parryT = 1.0f;
    G.player.facing = 0.0f;
    float through = GuestBlow(200, 1.5f, 200, 0, 2);
    G.parryT = 0;
    G.equip = EQ_MELEE;
    Check(through > 0, "a raised war mace does not turn a blow aside (%.0f damage)", through);
    G.health = HEALTH_MAX;
    G.armor = ARMOR_NONE;
    G.actor = 1;
    G.peers[1].pos = (Vector3){ 200, TerrainHeight(200, 1.5f), 1.5f };
    PlaceAt(200, 0, 0);
    SyncSelf();
    G.sleeping = false;
    WholeSwing((Vector3){ 200, TerrainHeight(200, 1.5f) + 1.0f, 1.5f }, (Vector3){ 0, 0, -1 }, EQ_MACE, 0);
    G.actor = 0;
    Settle(PVP_WINDUP + 0.3f);
    Check(fabsf((HEALTH_MAX - G.health) - 30.0f) < 0.5f, "the war mace's blow on a player: 60, halved between players (%.0f)", HEALTH_MAX - G.health);
    G.health = HEALTH_MAX;
    G.sleeping = false;
    RespawnPeople();
    ForgetFights(0);
    ForgetFights(1);

    // Out past the canals nobody calls the guards.
    GuestBlow(200, 1.5f, 200, 0, 1);
    Check(G.peers[1].wanted <= 0, "a fight far out east: no one is wanted");

    // Combat mode: the best of everything, unlimited arrows, and the guards keep out of it.
    ForgetFights(0);
    ForgetFights(1);
    G.combat = true;
    int bow = G.bow;
    lost = GuestBlow(3, 6, 3, 4.5f, 2);
    PlayerRecord r;
    CaptureRecord(&r);
    Check(lost > 0 && G.peers[1].wanted <= 0, "combat mode: the blow lands and no one is wanted (%.0f)", lost);
    Check(UseBow() == 2 && UseWeapon() == 2 && UseArmor() == ARMOR_BRONZE && UseMace() && r.bow == bow,
          "combat mode: best bow, sword, bronze armor and the war mace, while the record keeps the player's own bow");
    G.quiver = 3;
    G.equip = EQ_BOW;
    G.player.aiming = true;
    G.player.draw = 1.0f;
    G.cursorLocked = true;
    UpdatePlayer(0.01f, true);
    Check(G.quiver == 3, "combat mode: a shot takes no arrow from the quiver (%d left)", G.quiver);
    G.combat = false;
    G.pvp = true;
    G.peers[1] = (Peer){ 0 };
    G.health = HEALTH_MAX;
    G.role = NET_SOLO;
    RespawnPeople();
}


// Runs combat and the arrows for 'seconds', keeping the player alive; returns the damage taken and,
// in *moved, whether 'watch' moved while its bow was drawn.
static float UnderFire(float seconds, Vitals *watch, bool *movedDrawing, int *by)
{
    float taken = 0;
    bool wasDrawing = false;
    Vector3 last = watch ? watch->at : (Vector3){ 0 };
    if (movedDrawing) *movedDrawing = false;
    *by = BY_NONE;
    for (float t = 0; t < seconds; t += 0.02f) {
        G.health = HEALTH_MAX;
        G.sleeping = false;
        SyncSelf();
        CollectBodies();
        UpdateCombat(0.02f);
        UpdateArrows(0.02f);
        if (G.health < HEALTH_MAX) { taken += HEALTH_MAX - G.health; *by = G.hurtBy; }
        if (watch) {
            if (watch->drawing && wasDrawing && XZDist(watch->at, last) > 0.001f && movedDrawing) *movedDrawing = true;
            last = watch->at;
            wasDrawing = watch->drawing;
        }
    }
    G.health = HEALTH_MAX;
    return taken;
}

static void TestArchers(void)
{
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    RespawnPeople();
    for (int i = 0; i < MAX_ARROWS; i++) G.arrows[i].active = false;
    int by;
    bool moved;

    // The fishers' village guard, when the village turns on you, shoots from where it stands.
    int w = -1;
    for (int i = 0; i < G.villagerCount && w < 0; i++)
        if (G.villagers[i].kind == NPC_WARDEN && VillageAt(G.villagers[i].a) == VIL_FISHERS) w = i;
    int folk = VillagerWhere(NPC_VILLAGER, Anywhere);
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].kind == NPC_VILLAGER && VillageAt(G.villagers[i].a) == VIL_FISHERS) folk = i;
    if (w < 0) { Check(false, "no village guard at the fishers' village"); return; }
    Vector3 wp = G.villagers[w].a, fp = VillagerPos(&G.villagers[folk]);
    PlaceAt(fp.x + 1.2f, fp.z, 0);
    CollectFighters();
    DamagePerson(FighterByOwner(OWNER_VILLAGER + folk), 5);
    PlaceAt(wp.x - 16, wp.z + 4, 0);
    float taken = UnderFire(12, &G.villagers[w].vit, &moved, &by);
    Check(taken > 0 && by == BY_VILLAGERS && !moved, "the fishers' village guard shoots you from 16 m (%.0f damage in 12 s), standing still while it draws", taken);
    RespawnPeople();

    // The south gate's guards: after you, but you are over the canal, out of their reach.
    PlaceAt(0, 97, 0);
    for (int i = 0; i < G.villagerCount; i++) {
        Villager *v = &G.villagers[i];
        if (v->kind == NPC_GUARD && v->bow > 0 && v->a.z > 60) {
            CollectFighters();
            v->vit.hostile = 45;
            v->vit.target = 0;
        }
    }
    G.peers[0].wanted = 100;
    taken = UnderFire(12, NULL, NULL, &by);
    bool kept = true;
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].kind == NPC_GUARD && G.villagers[i].vit.override && !InCityLands(G.villagers[i].vit.at.x, G.villagers[i].vit.at.z)) kept = false;
    Check(taken > 0 && by == BY_GUARD && kept, "over the south canal, the gate guards shoot at you from the city's side (%.0f damage in 12 s)", taken);
    G.peers[0].wanted = 0;
    RespawnPeople();

    // A barbarian camp's bowman.
    int bowman = -1;
    for (int i = 0; i < MAX_RAIDERS && bowman < 0; i++)
        if (RaiderBowman(i) && !RaiderBandit(i)) bowman = i;
    int bowmen = 0;
    for (int i = 0; i < MAX_RAIDERS; i++) bowmen += RaiderBowman(i) && !RaiderBandit(i);
    Raider *b = &G.raiders[bowman];
    Vector3 c = CampCenter(b->camp);
    PlaceAt(c.x + 22, c.z, 0);
    taken = UnderFire(10, &b->vit, &moved, &by);
    Check(bowmen == 2 && taken > 0 && by == BY_BARBARIAN, "%d barbarian bowmen; one shoots you from 22 m (%.0f damage in 10 s)", bowmen, taken);
    for (int i = 0; i < MAX_RAIDERS; i++) G.raiders[i].vit.hostile = 0;
    RespawnPeople();
    for (int i = 0; i < MAX_ARROWS; i++) G.arrows[i].active = false;
    PlaceAt(11, 24, 0);
}


// The fishers' village across the river: its people, its fisher's trades, and the fine net.
static void TestFishers(void)
{
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    Check(VillageAt(G.traders[TR_FISHER].pos) == VIL_FISHERS && G.traders[TR_FISHER].offerCount >= 5 &&
          XZDist(G.traders[TR_FISHER].pos, G.stations[STN_FERRY_W]) < 60.0f,
          "the fishers' village stands across the river from the city, its fisher with %d offers", G.traders[TR_FISHER].offerCount);
    int people = 0, wardens = 0;
    for (int i = 0; i < G.villagerCount; i++) {
        if (VillageAt(G.villagers[i].a) != VIL_FISHERS) continue;
        people += G.villagers[i].kind == NPC_VILLAGER;
        wardens += G.villagers[i].kind == NPC_WARDEN && G.villagers[i].bow > 0;
    }
    int allWardens = 0;
    for (int i = 0; i < G.villagerCount; i++) allWardens += G.villagers[i].kind == NPC_WARDEN && G.villagers[i].bow > 0;
    Check(people >= 2 && wardens == 1 && allWardens == 3, "%d fisherfolk and a village guard with a bow (one in each of the %d villages)", people, allWardens);

    // A cast of the net: 2 fish, 4 with the fine net.
    int r = -1;
    for (int i = 0; i < G.resCount && r < 0; i++)
        if (G.res[i].kind == RES_FISH && VillageAt(G.res[i].pos) == VIL_FISHERS) r = i;
    if (r < 0) { Check(false, "no fishing spot by the fishers' village"); return; }
    for (int i = 0; i < BAG_MAX; i++) G.bag[i] = (Slot){ IT_NONE, 0 };
    G.food = FOOD_MAX;
    G.tools &= ~TOOL_NET;
    PlaceAt(G.res[r].pos.x - 3, G.res[r].pos.z, 0);
    G.res[r].regrow = 0;
    Act(RQ_GATHER, &r, 1);
    int plain = BagCount(IT_FISH);
    BagAdd(IT_REEDS, 8);
    BagAdd(IT_COPPER, 2);
    Barter(TR_FISHER, 0);
    bool net = (G.tools & TOOL_NET) != 0;
    G.res[r].regrow = 0;
    Act(RQ_GATHER, &r, 1);
    Check(plain == 2 && net && BagCount(IT_FISH) == 2 + 4, "a cast brings 2 fish; with the fisher's fine net (8 reeds, 2 copper ore) 4 (%d in all)", BagCount(IT_FISH));
    G.tools &= ~TOOL_NET;
    for (int i = 0; i < BAG_MAX; i++) G.bag[i] = (Slot){ IT_NONE, 0 };
    PlaceAt(11, 24, 0);
}


static void TestSave(void)
{
    SetSaveSlot(2);
    G.hasMace = true;
    G.equip = EQ_MACE;
    int far = G.animalCount - 1;
    G.animals[far].active = false;
    G.animals[far].respawn = -1.0f;
    G.day = 7;
    Check(SaveGame(), "saved to %s", SaveFileName(2));
    GameInit();
    Check(LoadGame(), "loaded it back");
    Check(G.hasMace && G.equip == EQ_MACE, "the war mace is kept, and in hand");
    Check(!G.animals[far].active && G.animals[far].respawn < 0, "animal #%d (past the old 64-animal limit) waits for spring", far);
    Check(G.day == 7, "day %d", G.day);
}

bool SnapshotRoundTrip(int *size);

// A host with a guest in slot 1. There is no network here: what the host sends the guest goes nowhere.
static void TestHostWorld(void)
{
    G.role = NET_HOST;
    G.self = G.actor = 0;
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND };
    snprintf(G.peers[1].name, NAME_LEN, "Guest");
    PlaceAt(11, 24, 0);

    // Wolves go for the guest alone out on the plain, not for the host at home.
    Animal *w = NULL;
    for (int i = 0; i < G.animalCount && !w; i++)
        if (G.animals[i].active && G.animals[i].type == AN_WOLF && G.animals[i].pos.x > RIVER_X1 + 20 &&
            !PeopleNear((Vector3){ G.animals[i].pos.x + 10, 0, G.animals[i].pos.z }, SAFE_RADIUS)) w = &G.animals[i];
    if (!w) { Check(false, "no wolf east of the river away from people"); return; }
    Calm(w);
    G.peers[1].pos = (Vector3){ w->pos.x + 10, TerrainHeight(w->pos.x + 10, w->pos.z), w->pos.z };
    G.peers[1].aggro = 0;
    G.health = HEALTH_MAX;
    for (int k = 0; k < 50; k++) {
        CollectBodies();
        UpdateCombat(0.02f);
        UpdatePlayerSafety(0.02f);
        Wild(0.02f);
    }
    Check(G.peers[1].alone && !G.peers[0].alone, "the guest is alone outside the walls, the host at home is not");
    Check(w->state == ST_HUNT && w->target == 1, "the pack hunts the guest (state %d, target %d)", w->state, w->target);
    Check(G.health == HEALTH_MAX, "the host is left alone");
    CalmBeasts(1);
    Check(w->state == ST_FLEE, "a guest brought down: the pack gives up (state %d)", w->state);

    // Snakes and boars watch whichever player is nearest.
    Animal *sn = First(AN_SNAKE);
    if (sn) {
        Calm(sn);
        sn->lair = sn->pos;
        G.peers[1].pos = (Vector3){ sn->pos.x + 2.0f, sn->pos.y, sn->pos.z };
        G.peers[1].flags = PF_GROUND;
        Wild(0.02f);
        Check(sn->state == ST_ALERT && sn->target == 1, "a snake rears at the guest beside it (state %d)", sn->state);
        G.peers[1].pos.x += 30;
        for (int k = 0; k < 300; k++) Wild(0.02f);
    }

    // Requests: the host's half refuses what is out of reach or already gone.
    int r = -1;
    for (int i = 0; i < G.resCount && r < 0; i++)
        if (G.res[i].kind == RES_REEDS && G.res[i].regrow <= 0) r = i;
    int res[REQ_ARGS], nres;
    G.peers[1].pos = (Vector3){ G.res[r].pos.x + 30, 0, G.res[r].pos.z };
    Check(!ServeRequest(1, RQ_GATHER, &r, 1, res, &nres), "cutting reeds from 30 m away is refused");
    G.peers[1].pos = (Vector3){ G.res[r].pos.x + 1, 0, G.res[r].pos.z };
    Check(ServeRequest(1, RQ_GATHER, &r, 1, res, &nres) && G.res[r].regrow > 0, "next to them the guest may cut the reeds");
    Check(!ServeRequest(1, RQ_GATHER, &r, 1, res, &nres), "the same reeds cannot be cut twice");
    int bad = 99999;
    Check(!ServeRequest(1, RQ_GATHER, &bad, 1, res, &nres) && !ServeRequest(1, RQ_CARCASS, &bad, 1, res, &nres),
          "nonsense indexes are refused");

    // A carcass goes to whoever asks first, with the arrows in it.
    Animal *g = First(AN_GAZELLE);
    int gi = (int)(g - G.animals);
    g->state = ST_DEAD;
    g->timer = 100;
    g->arrowsIn = 2;
    G.peers[1].pos = g->pos;
    Check(ServeRequest(1, RQ_CARCASS, &gi, 1, res, &nres) && nres == 2 && res[0] == AN_GAZELLE && res[1] == 2 && !g->active,
          "the guest takes the gazelle carcass and its 2 arrows");
    Check(!ServeRequest(0, RQ_CARCASS, &gi, 1, res, &nres), "the host cannot take it a second time");

    // The farm is shared: a plot sown by the guest is no longer free for the host.
    int plot[2] = { 0, PLOT_SOW };
    G.plots[0].state = PLOT_EMPTY;
    G.peers[1].pos = G.plots[0].pos;
    G.day = 1;
    G.hour = 8;
    bool sown = ServeRequest(1, RQ_PLOT, plot, 2, res, &nres);
    Check(sown && G.plots[0].state == PLOT_WHEAT, "the guest sows plot 1");
    Check(!PlotServe(0, PLOT_SOW), "the host finds it already sown");

    // Raiders go for the guest who walks into their camp.
    G.peers[1].pos = CampCenter(0);
    G.peers[1].pos.x += 6;
    for (int k = 0; k < 20; k++) {
        CollectBodies();
        UpdateCombat(0.05f);
    }
    int after = 0;
    for (int i = 0; i < MAX_RAIDERS; i++) after += G.raiders[i].vit.hostile > 0 && G.raiders[i].vit.target == 1;
    Check(after >= 2, "%d raiders turn on the guest in their camp", after);
    CalmFor(1);
    int still = 0;
    for (int i = 0; i < MAX_RAIDERS; i++) still += G.raiders[i].vit.hostile > 0;
    Check(still == 0, "a guest brought down: the raiders let them go (%d still angry)", still);

    // The night passes only once both lie in bed.
    G.peers[1].pos = G.houses[1].stations[0];
    G.peers[1].flags = PF_GROUND | PF_BED | PF_SLEEP;
    G.hour = 21.0f;
    G.day = 4;
    PlaceAt(G.stations[STN_BED].x - 1, G.stations[STN_BED].z, 0);
    G.panel = PANEL_NONE;
    G.sleeping = false;
    GameUpdate();
    Check(G.day == 4 && G.hour > 20.9f, "the guest alone in bed: the night does not pass yet");
    G.waitBed = true;
    GameUpdate();
    Check(G.day == 5 && fabsf(G.hour - 6.0f) < 0.1f && !G.waitBed, "both in bed: dawn of day %d (%.1f h)", G.day, G.hour);

    int size = 0;
    bool same = SnapshotRoundTrip(&size);
    Check(same && size > 1000, "a picture of the world reads back byte for byte (%d bytes)", size);

    // The host keeps every player's things in its save.
    PlayerRecord rec = { 0 };
    snprintf(rec.name, NAME_LEN, "Guest");
    rec.slot = 1;
    rec.pos = G.houses[1].door;
    rec.bagSlots = BAG_START + 2;
    rec.quiver = 7;
    rec.quiverMax = QUIVER_START;
    rec.food = 55;
    rec.health = 90;
    rec.bag[0] = (Slot){ IT_HERB, 3 };
    KeepRecord(&rec);
    Check(SaveNetGame(), "the host saves the game");
    G.recordCount = 0;
    int day = G.day;
    GameInit();
    bool loaded = LoadNetGame();
    Check(loaded && G.day == day, "loads it back: day %d", G.day);
    const PlayerRecord *back = FindRecord("guest");
    Check(back && back->slot == 1 && back->bagSlots == BAG_START + 2 && back->bag[0].item == IT_HERB && back->bag[0].count == 3,
          "the guest's baskets are kept under their name");
    remove("sumer-mp.sav");
    G.role = NET_SOLO;
}

// The music follows the day, the fight and the night, from facts every player's game holds.
static int MoodAfter(float seconds)
{
    for (float t = 0; t < seconds; t += 0.1f) MusicUpdate(0.1f, true);
    return MusicMood();
}

static void MoodIs(float seconds, int want, const char *what)
{
    int got = MoodAfter(seconds);
    Check(got == want, "music: %s (mood %d, wanted %d)", what, got, want);
}

static void TestMusic(void)
{
    static float quiet[32 * 2];
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    RespawnPeople();
    MusicRender(0, quiet, 32);   // gets the tunes ready without a sound device
    G.sleeping = G.waitBed = false;
    G.night = 0;
    G.health = 100;
    G.hurtT = 0;
    G.pvp = G.combat = false;
    PlaceAt(0, -200, 0);
    MoodIs(15, 0, "the morning tune in a quiet day");

    G.night = 0.7f;
    MoodIs(1, 2, "the night tune at night");
    G.night = 0.45f;
    MoodIs(1, 2, "dusk does not flip the tune back and forth");
    G.night = 0.3f;
    MoodIs(1, 0, "day again once it is light");

    Animal *w = First(AN_WOLF);
    if (!w) { Check(false, "no wolf to test the music with"); return; }
    w->pos = (Vector3){ G.player.pos.x + 20, G.player.pos.y, G.player.pos.z };
    w->state = ST_HUNT;
    w->target = G.self;
    MoodIs(0.2, 1, "a wolf pack hunting you brings the fight");
    w->state = ST_CALM;
    MoodIs(6, 1, "the fight tune lasts a while after it ends");
    MoodIs(8, 0, "then the morning tune returns");
    w->state = ST_HUNT;
    w->pos.x += 200;
    MoodIs(0.2, 0, "a wolf 200 m away is no threat");
    w->state = ST_CALM;

    HurtPlayer(5, BY_GUARD);
    MoodIs(0.2, 1, "a blow on you brings the fight");
    G.sleeping = true;
    MoodIs(0.2, 0, "being brought down ends it");
    G.sleeping = false;
    MoodAfter(15);

    int g = VillagerWhere(NPC_GUARD, Anywhere);
    Vector3 gp = VillagerPos(&G.villagers[g]);
    PlaceAt(gp.x + 8, gp.z, 0);
    G.villagers[g].vit.hostile = 5;
    G.villagers[g].vit.target = G.self;
    MoodIs(0.2, 1, "a guard after you brings the fight");
    G.villagers[g].vit.hostile = 0;
    MoodAfter(15);
    G.villagers[g].vit.hostile = 5;
    G.villagers[g].vit.target = 1;
    MoodIs(0.2, 0, "a guard after someone else is no threat to you");
    G.villagers[g].vit.hostile = 0;

    PlaceAt(0, -200, 0);
    G.peers[1].active = true;
    G.peers[1].flags = 0;
    G.peers[1].pos = (Vector3){ 30, 0, -200 };
    G.pvp = true;
    MoodIs(0.2, 0, "another player 30 m away, no fight, no combat mode");
    G.peers[1].pos.x = 15;
    G.peers[1].swingT = 0.3f;
    MoodIs(0.2, 1, "a player swinging a weapon nearby brings the fight");
    G.peers[1].swingT = 0;
    MoodAfter(15);
    G.combat = true;
    G.peers[1].pos.x = 50;
    MoodIs(0.2, 1, "in combat mode another player within 60 m brings the fight");
    G.peers[1].active = false;
    G.pvp = G.combat = false;
    MoodAfter(15);

    // Level choices are remembered between 0 and 3.
    MusicSetLevel(2);
    Check(MusicLevel() == 2, "music: volume level is kept (%d)", MusicLevel());
    MusicSetLevel(7);
    Check(MusicLevel() == 3, "music: volume level is clamped (%d)", MusicLevel());
    MusicSetLevel(2);
}

// The warning mark before a blow between players, and how it comes out: yellow, then green or red.
static void TestPlayerMarks(void)
{
    G.role = NET_HOST;
    G.self = G.actor = 0;
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND, .equip = EQ_MELEE };
    snprintf(G.peers[1].name, NAME_LEN, "Guest");
    RespawnPeople();
    ForgetFights(0);
    ForgetFights(1);
    G.armor = ARMOR_NONE;
    G.combat = false;
    G.pvp = true;
    G.equip = EQ_MELEE;
    G.parryT = 0;
    G.player.facing = 0.0f;

    // Out east, past the canals: no guards. The guest swings; for a moment the host sees yellow over them.
    GuestSwing(200, 1.5f, 200, 0, 2);
    Check(G.peers[1].mark == MARK_WARN && G.health == HEALTH_MAX, "a swing at a player shows yellow first and has not landed (mark %d, health %.0f)", G.peers[1].mark, G.health);
    Settle(PVP_WINDUP - 0.12f);
    Check(G.health == HEALTH_MAX && G.peers[1].mark == MARK_WARN, "still yellow a moment before it lands (health %.0f)", G.health);
    Settle(0.3f);
    Check(G.health < HEALTH_MAX && G.peers[1].mark == MARK_HIT, "then it lands and the mark turns red (health %.0f, mark %d)", G.health, G.peers[1].mark);
    float plain = HEALTH_MAX - G.health;
    Settle(1.3f);
    Check(G.peers[1].mark == MARK_NONE, "the mark fades (%d)", G.peers[1].mark);

    // Moving out of reach in the moment: the blow finds no one.
    GuestSwing(200, 1.5f, 200, 0, 2);
    PlaceAt(200, -8, 0);
    SyncSelf();
    Settle(PVP_WINDUP + 0.3f);
    Check(G.health == HEALTH_MAX && G.peers[1].mark == MARK_NONE, "a blow on someone who stepped away finds no one (health %.0f, mark %d)", G.health, G.peers[1].mark);

    // A raised weapon in time turns it aside: green over the swinger.
    G.parryT = 1.0f;
    float through = GuestBlow(200, 1.5f, 200, 0, 2);
    Check(through == 0 && G.peers[1].mark == MARK_PARRIED, "a parry in the moment: no harm, green over the swinger (%.0f, mark %d)", through, G.peers[1].mark);
    G.parryT = 0;

    // And a parry too late is no parry.
    G.parryT = 0;
    GuestSwing(200, 1.5f, 200, 0, 2);
    Settle(PVP_WINDUP - 0.1f);
    G.parryT = 1.0f;
    Settle(0.4f);
    Check(G.health == HEALTH_MAX && G.peers[1].mark == MARK_PARRIED, "a parry raised just before it lands still counts (health %.0f, mark %d)", G.health, G.peers[1].mark);
    G.parryT = 0;

    // The host swings at a guest who parries: the host is stunned a while and sees green.
    ForgetFights(0);
    ForgetFights(1);
    G.peers[1].pos = (Vector3){ 200, TerrainHeight(200, 1.5f), 1.5f };
    G.peers[1].flags = PF_GROUND | PF_PARRY;
    G.peers[1].facing = PI;   // facing -z, toward the host
    G.peers[1].equip = EQ_MELEE;
    PlaceAt(200, 0, 0);
    SyncSelf();
    G.sleeping = false;
    G.health = HEALTH_MAX;
    G.swingCool = 0;
    G.actor = 0;
    WholeSwing((Vector3){ 200, G.player.pos.y + 1.0f, 0 }, (Vector3){ 0, 0, 1 }, EQ_MELEE, 2);
    Settle(PVP_WINDUP + 0.3f);
    Check(G.peers[0].mark == MARK_PARRIED && G.swingCool >= 0.85f, "the host's blow is parried: green and stunned (mark %d, cooldown %.2f)", G.peers[0].mark, G.swingCool);

    // Left open: the guest's quick answer, before the green fades, hits harder than a plain blow.
    float answer = GuestBlow(200, 1.5f, 200, 0, 2);
    (void)answer;
    G.peers[0].mark = MARK_PARRIED;
    G.peers[0].markT = 0.6f;
    G.peers[1].flags = PF_GROUND;
    GuestSwing(200, 1.5f, 200, 0, 2);
    G.peers[0].mark = MARK_NONE;
    Settle(PVP_WINDUP + 0.3f);
    float riposte = HEALTH_MAX - G.health;
    Check(fabsf(riposte - plain * 1.25f) < 0.6f, "a quick answer to a parried blow hits a quarter harder (%.1f against %.1f)", riposte, plain);

    G.peers[1] = (Peer){ 0 };
    G.peers[0].mark = MARK_NONE;
    G.health = HEALTH_MAX;
    G.role = NET_SOLO;
    G.pvp = true;
    G.swingCool = 0;
    RespawnPeople();
}

// Red lights at the edges of the screen show which way a blow came from.
static void TestHitLights(void)
{
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    G.sleeping = false;
    G.player.yaw = 0;
    PlaceAt(0, -200, 0);
    // Looking along yaw 0 means looking toward -z: that is ahead; +x is on the right.
    struct { const char *name; Vector3 src; int light; } cases[] = {
        { "ahead", { 0, 0, -12 }, 0 }, { "behind", { 0, 0, 12 }, 1 }, { "to the left", { -12, 0, 0 }, 2 }, { "to the right", { 12, 0, 0 }, 3 },
    };
    for (int c = 0; c < 4; c++) {
        for (int k = 0; k < 4; k++) G.hitLight[k] = 0;
        G.health = HEALTH_MAX;
        Vector3 src = { G.player.pos.x + cases[c].src.x, 0, G.player.pos.z + cases[c].src.z };
        HurtPlayerFrom(10, BY_PLAYER + 1, &src);
        int strongest = 0;
        for (int k = 1; k < 4; k++) if (G.hitLight[k] > G.hitLight[strongest]) strongest = k;
        Check(strongest == cases[c].light && G.hitLight[cases[c].light] > 0.5f, "a blow from %s lights the %s edge (%.2f %.2f %.2f %.2f)", cases[c].name,
              (const char *[]){ "top", "bottom", "left", "right" }[cases[c].light], G.hitLight[0], G.hitLight[1], G.hitLight[2], G.hitLight[3]);
    }
    // Turning around turns the lights with you: a blow from -z, with yaw PI (looking toward +z), is behind.
    for (int k = 0; k < 4; k++) G.hitLight[k] = 0;
    G.player.yaw = PI;
    Vector3 north = { G.player.pos.x, 0, G.player.pos.z - 12 };
    HurtPlayerFrom(10, BY_PLAYER + 1, &north);
    Check(G.hitLight[1] > 0.5f && G.hitLight[0] < 0.1f, "turned around, the same blow is behind you (%.2f front, %.2f back)", G.hitLight[0], G.hitLight[1]);
    G.player.yaw = 0;
    for (int k = 0; k < 4; k++) G.hitLight[k] = 0;
    HurtPlayer(5, BY_NONE);
    Check(G.hitLight[0] + G.hitLight[1] + G.hitLight[2] + G.hitLight[3] == 0 && G.flinchT > 0, "a hurt from nowhere in particular lights no edge, but the body still flinches");
    G.health = HEALTH_MAX;
    G.flinchT = 0;
}

// A battle royale: twenty players, no guards or raiders, houses of no use, fifteen statues, no round for one
// player alone, a countdown once two are in, a round set down far out in the land, blessings that stick, a
// sandstorm closing in, the winner's experience, and the fallen out to watch.
static void TestRoyale(void)
{
    SetRoyale(true);
    GameInit();
    int guards = 0;
    for (int i = 0; i < G.villagerCount; i++) guards += G.villagers[i].kind == NPC_GUARD || G.villagers[i].kind == NPC_WARDEN;
    Check(PlayerLimit() == 20 && guards == 0 && FighterCount() > 0, "battle royale: twenty players, no guards or wardens (%d), people still about", guards);
    CollectFighters();
    int raiders = 0;
    for (int i = 0; i < FighterCount(); i++) {
        Vector3 pos;
        float hp, maxHp;
        const char *name;
        bool hostile, dead;
        if (FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead) && (strstr(name, "Raider") || strstr(name, "arbarian") || strstr(name, "aravan"))) raiders++;
    }
    Check(raiders == 0, "no raiders, barbarians or caravan guards (%d)", raiders);
    int dry = 0, outside = 0;
    for (int i = 0; i < StatueCount(); i++) {
        Vector3 p = StatuePos(i);
        dry += !InWater(p.x, p.z);
        outside += !InsideWalls(p.x, p.z, 0.0f);
    }
    Check(StatueCount() == 15 && dry == 15 && outside >= 10, "15 statues on dry ground, %d of them out in the land", outside);
    Check(StormRadius(0) > 760.0f && StormRadius(2000) < 30.0f && StormRadius(300) < StormRadius(200), "the storm starts beyond the map's corners and closes to the city (%.0f m at the end)", StormRadius(2000));

    // Alone, no round starts, not even when asked; with a second player in, one starts after half a minute.
    G.role = NET_SOLO;
    G.player.pos = G.stations[STN_STORAGE];
    FindTarget(true);
    Check(!(G.target.kind == TGT_STATION && G.target.index == STN_STORAGE), "a house's storeroom is of no use");
    RoyaleStart();
    RoyaleUpdate(1.0f);
    Check(RoyalePhase() == RP_WAIT && RoyaleCountdown() < 0, "one player alone: no round, no countdown (phase %d)", RoyalePhase());
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND };
    snprintf(G.peers[1].name, NAME_LEN, "Bob");
    G.peers[1].pos = (Vector3){ 0, 0, 0 };
    RoyaleUpdate(0.5f);
    Check(RoyaleCountdown() < 0, "two players in, neither ready: no countdown");
    G.peers[1].flags |= PF_READY;
    RoyaleUpdate(0.5f);
    Check(RoyaleCountdown() < 0, "only Bob ready: still none");
    if (!MatchReady()) ToggleReady();
    SyncSelf();
    RoyaleUpdate(0.5f);
    float wait = RoyaleCountdown();
    RoyaleUpdate(0.5f);
    Check(RoyalePhase() == RP_WAIT && wait > 9.0f && wait <= 10.0f && RoyaleCountdown() < wait, "both ready: the round counts down from ten seconds (%.1f s)", wait);
    if (MatchReady()) ToggleReady();
    SyncSelf();
    RoyaleUpdate(0.1f);
    Check(RoyaleCountdown() < 0, "one stops being ready: the countdown stops");
    ToggleReady();
    SyncSelf();
    RoyaleUpdate(0.1f);
    RoyaleCountdownTo(0.01f);
    RoyaleUpdate(0.02f);
    Vector3 at = G.player.pos;
    float far = XZDist(at, (Vector3){ 0, 0, CITY_Z });
    Check(RoyalePhase() == RP_RUN && far > 200.0f && !InWater(at.x, at.z) && RoyaleStarted() == 2, "the round begins %.0f m out from the city, on dry land, two players in it", far);
    RoyaleUpdate(0.02f);
    Check(!MatchReady(), "once the round begins, the player's ready is taken back for the next one");
    // What every player's game is told of the round: how many began it (a guest once read 0: "2 of 0 standing").
    {
        static unsigned char buf[64];
        Writer w = { buf, 0, sizeof(buf), false };
        WriteRoyale(&w);
        Reader r = { buf, w.n, 0, false };
        G.role = NET_CLIENT;
        ReadRoyale(&r);
        G.role = NET_SOLO;
        Check(!r.bad && r.at == w.n && RoyaleStarted() == 2 && RoyalePhase() == RP_RUN, "a guest reads the round as begun by two");
    }
    int s = 0;
    for (int i = 0; i < StatueCount(); i++)
        if (i % 3 == 0) s = i;
    G.player.pos = StatuePos(s);
    SyncSelf();
    int res[4], nres = 0, idx = s;
    bool ok = ServeRequest(0, RQ_STATUE, &idx, 1, res, &nres);
    if (ok) GrantBoon(res[1], res[0]);
    bool again = ServeRequest(0, RQ_STATUE, &idx, 1, res, &nres);
    Check(ok && !again && fabsf(RoyaleAttack() - 1.05f) < 0.001f && StatueClaimed(s), "Ninurta's statue gives +5%% attack speed once (now x%.2f); the second prayer gets nothing", RoyaleAttack());
    G.player.pos = (Vector3){ 500, TerrainHeight(500, 500), 500 };
    Check(!InStorm(G.player.pos), "a minute in, the storm has not reached the map's edge yet");

    // Bob falls: the player is the last one standing and gains ten experience for each of the two who began.
    long xp = AccountXp();
    G.peers[1].flags |= PF_OUT;
    SyncSelf();
    RoyaleUpdate(0.016f);
    Check(RoyalePhase() == RP_OVER && RoyaleWinner() == 0 && AccountXp() == xp + 2 * XP_WIN && strstr(G.msg, "Congratulations"),
          "the last one standing wins and gains %ld experience: \"%s\"", AccountXp() - xp, G.msg);

    // The next round counts down once both are ready again; brought down in it, the player is out and watches, and Bob wins.
    RoyaleUpdate(0.016f);
    Check(RoyaleCountdown() < 0, "after the round, the next waits for everyone to be ready again");
    ToggleReady();
    SyncSelf();
    RoyaleUpdate(0.016f);
    Check(RoyaleCountdown() > 9.0f, "both ready again: the next round counts down (%.1f s)", RoyaleCountdown());
    RoyaleCountdownTo(0.01f);
    RoyaleUpdate(0.02f);
    // What Bob sent before he heard of the new round still says he is out: the round must not end on that.
    int stale = ReportedFlags(&G.peers[1], PF_GROUND | PF_OUT);
    G.peers[1].flags = stale;
    RoyaleUpdate(0.016f);
    bool on = RoyalePhase() == RP_RUN && RoyaleAlive() == 2;
    int in = ReportedFlags(&G.peers[1], PF_GROUND), fell = ReportedFlags(&G.peers[1], PF_GROUND | PF_OUT);
    Check(on && !(stale & PF_OUT) && !(in & PF_OUT) && (fell & PF_OUT),
          "the next round goes on though Bob's last message from the old one says he is out; once heard back in, his fall counts");
    HurtPlayerFrom(500, BY_STORM, NULL);
    SyncSelf();
    RoyaleUpdate(0.016f);
    Check(OutOfRound() && (G.peers[0].flags & PF_OUT) && RoyalePhase() == RP_OVER && RoyaleWinner() == 1, "brought down, the player is out and watches; Bob wins that round");
    G.peers[1].active = false;
    if (MatchReady()) ToggleReady();

    SetRoyale(false);
    GameInit();
}

// Sumer Party: no guards, ready and a vote, four games of four minutes with scores, the top three's experience.
static void TestParty(void)
{
    SetParty(true);
    GameInit();
    int guards = 0;
    for (int i = 0; i < G.villagerCount; i++) guards += G.villagers[i].kind == NPC_GUARD || G.villagers[i].kind == NPC_WARDEN;
    Check(guards == 0 && PartyPhase() == PP_WAIT, "a party: no guards (%d), waiting for players", guards);
    G.role = NET_HOST;
    G.self = G.actor = 0;
    G.food = 10;
    PartyUpdate(0.1f);
    Check(G.food == FOOD_MAX, "food stays full in a party");
    G.player.pos = G.stations[STN_STORAGE];
    FindTarget(true);
    Check(!(G.target.kind == TGT_STATION && G.target.index == STN_STORAGE), "the houses are of no use");

    // Two players: no start until both are ready; a vote drops one game, the other four are played.
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND | PF_READY | ((PG_HIDE + 1) << PF_VOTE_SHIFT) };
    snprintf(G.peers[1].name, NAME_LEN, "Bob");
    SetPartyVote(PG_HIDE);
    SyncSelf();
    PartyUpdate(0.1f);
    Check(PartyPhase() == PP_WAIT && PartyVotes(PG_HIDE) == 2, "Bob ready, the player not: still waiting; two votes against hide and seek");
    ToggleReady();
    SyncSelf();
    PartyUpdate(0.1f);
    Check(PartyPhase() == PP_COUNT, "both ready: the party counts down");
    for (int k = 0; k < 120 && PartyPhase() == PP_COUNT; k++) PartyUpdate(0.1f);
    int seen[PG_COUNT] = { 0 }, g0 = PartyGame();
    Check(PartyPhase() == PP_GAME && g0 >= 0 && g0 != PG_HIDE && !MatchReady(), "ten seconds later the first game begins: %s (not the one voted out)", PartyGameName(g0));
    // Four games, each four minutes, with half a minute between; points as they come, and the top three's bonus.
    for (int k = 0; k < PARTY_GAMES; k++) {
        int g = PartyGame();
        if (g >= 0) seen[g]++;
        if (g == PG_DATES) {
            // Date stashing: the points are the dates carried, one for every five.
            Check(BagCount(IT_DATES) == 0, "date stashing: everyone starts with no dates");
            BagAdd(IT_DATES, (k == 0 ? 7 : 1) * 5 + 4);
            G.peers[1].dates = 200;
            SyncSelf();
            PartyUpdate(0.1f);
            Check(PartyRound(0) == (k == 0 ? 7 : 1) && PartyRound(1) == 30, "a point for every five dates carried (%d), thirty at most (%d)", PartyRound(0), PartyRound(1));
            G.peers[1].dates = 5 * 5 + 3;
        } else {
            PartyScore(1, 5);
            PartyScore(0, k == 0 ? 7 : 1);
        }
        if (g == PG_LAVA) {
            Vector3 roof = G.player.pos;
            float up = roof.y - TerrainHeight(roof.x, roof.z);
            Check(up > 1.5f, "floor is lava: the game starts up on a roof (%.1f m over the ground)", up);
            G.player.pos.y = TerrainHeight(roof.x, roof.z);
            SyncSelf();
            float h0 = G.health;
            for (int t = 0; t < 30; t++) PartyUpdate(0.1f);
            Check(G.health == h0, "the first seconds of the game are a grace: nothing burns yet");
            for (int t = 0; t < 11; t++) PartyUpdate(0.1f);
            Check(h0 - G.health > 3.9f && h0 - G.health < 8.1f, "down on the ground the lava burns about 8 a second, through bronze (%.1f)", h0 - G.health);
            G.player.pos = roof;
            G.health = HEALTH_MAX;
        }
        if (g == PG_ARCHERS) {
            G.equip = EQ_MELEE;
            PartyUpdate(0.1f);
            Check(G.equip == EQ_BOW, "one-shot archers: the bow and nothing else");
            int r0 = PartyRound(0), r1 = PartyRound(1);
            PartyDeath(1, 0);
            Check(PartyRound(0) == r0 + 6 && PartyRound(1) == r1 - 2, "a kill: +6 for the archer, -2 for the one brought down");
            PartyScore(0, -6);
            PartyScore(1, 2);
            // A stray arrow into the townsfolk: they take it, and no one turns on the archer.
            CollectFighters();
            int folk = -1;
            for (int i = 0; i < FighterCount() && folk < 0; i++) {
                Vector3 pos;
                float hp, maxHp;
                const char *name;
                bool hostile, dead;
                if (FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead) && !dead && strstr(name, "Raider") == NULL && strstr(name, "Barbarian") == NULL && strstr(name, "Bandit") == NULL) folk = i;
            }
            G.actor = 0;
            if (folk >= 0) DamagePerson(folk, 5.0f);
            int angry = 0;
            for (int i = 0; i < FighterCount(); i++) {
                Vector3 pos;
                float hp, maxHp;
                const char *name;
                bool hostile, dead;
                if (FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead) && hostile) angry++;
            }
            Check(folk >= 0 && angry == 0, "one-shot archers: an arrow into the townsfolk turns no one on the archer (%d hostile)", angry);
        }
        if (g == PG_DEFENCE) {
            int outside = 0, home = 0, foe = -1;
            for (int i = 0; i < MAX_RAIDERS; i++) {
                bool near = XZDist(G.raiders[i].pos, (Vector3){ 0, 0, CITY_Z }) < CITY_A + 60.0f;
                outside += !G.raiders[i].vit.dead && !InsideWalls(G.raiders[i].pos.x, G.raiders[i].pos.z, 0.0f) && near && !RaiderBenched(i);
                home += RaiderBenched(i) && !near;
            }
            Check(outside == 16 && home == 8, "city defence for two: the barbarians and bandits start just outside the walls (%d), the raiders stay at their camps (%d)", outside, home);
            CollectFighters();
            for (int i = 0; i < FighterCount() && foe < 0; i++) {
                Vector3 pos;
                float hp, maxHp;
                const char *name;
                bool hostile, dead;
                if (FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead) && !dead && (strstr(name, "Barbarian") || strstr(name, "Raider") || strstr(name, "Bandit"))) foe = i;
            }
            int r0 = PartyRound(0);
            G.actor = 0;
            if (foe >= 0) DamagePerson(foe, 10000.0f);
            Check(foe >= 0 && PartyRound(0) == r0 + 2, "one of them brought down: +2");
            int down = 0;
            for (int i = 0; i < MAX_RAIDERS; i++) down += G.raiders[i].vit.dead;
            for (int t = 0; t < 590; t++) UpdateRaiders(0.1f);
            int still = 0;
            for (int i = 0; i < MAX_RAIDERS; i++) still += G.raiders[i].vit.dead;
            for (int t = 0; t < 20; t++) UpdateRaiders(0.1f);
            int after = 0;
            for (int i = 0; i < MAX_RAIDERS; i++) after += G.raiders[i].vit.dead;
            Check(down == 1 && still == 1 && after == 0, "and back outside the walls a minute later (%d, %d, %d down)", down, still, after);
            PartyScore(0, -2);
        }
        int before0 = PartyTotal(0), before1 = PartyTotal(1);
        for (int t = 0; t < 2500 && PartyPhase() == PP_GAME; t++) {
            SyncSelf();
            PartyUpdate(0.1f);
        }
        int won = k == 0 ? 0 : 1;
        Check(PartyTotal(won) - (won ? before1 : before0) == (won ? 5 : 7) + 10 && PartyTotal(1 - won) - (won ? before0 : before1) == (won ? 1 : 5) + 6,
              "game %d (%s) over after four minutes: the winner's points +10, the second's +6 (totals %d and %d)", k + 1, PartyGameName(g), PartyTotal(0), PartyTotal(1));
        if (k < PARTY_GAMES - 1) {
            Check(PartyPhase() == PP_BREAK, "then half a minute's break");
            for (int t = 0; t < 400 && PartyPhase() == PP_BREAK; t++) PartyUpdate(0.1f);
        }
    }
    int all = 0;
    for (int g = 0; g < PG_COUNT; g++) all += seen[g] == 1;
    Check(all == 4 && seen[PG_HIDE] == 0, "four different games played, hide and seek left out");
    Check(PartyPhase() == PP_END && strstr(G.msg, "party is over") != NULL, "the party is over, the top three told: \"%s\"", G.msg);
    for (int t = 0; t < 400 && PartyPhase() == PP_END; t++) {
        SyncSelf();
        PartyUpdate(0.1f);
    }
    Check(PartyPhase() == PP_WAIT && PartyTotal(0) == 0 && PartyTotal(1) == 0, "then the scores start again from nothing (phase %d, %d and %d)", PartyPhase(), PartyTotal(0), PartyTotal(1));

    // What a guest is told: the phase, the games and the scores.
    {
        PartyScore(1, 3);
        static unsigned char buf[256];
        Writer w = { buf, 0, sizeof(buf), false };
        WriteParty(&w);
        Reader r = { buf, w.n, 0, false };
        ReadParty(&r);
        Check(!r.bad && r.at == w.n, "a guest reads the party as the host wrote it (%d bytes)", w.n);
    }
    // In a game, a kill is +6 for whoever did it and -2 for the fallen; a guest who never says ready is sent away.
    G.peers[1].active = false;
    if (MatchReady()) ToggleReady();
    SetParty(false);
    GameInit();
}

// Hide and seek: one seeker, the others hidden as townsfolk among a bigger crowd; found by one blow
// and sent off to the farthest village; points for lasting, for finding, and a loss for the seeker
// who brings down too many townsfolk.
void PartySeekerForTest(int s);

// Townsfolk drawn as from the middle of the city, every one of them in sight: how many carry a load.
static int LoadsInCity(void)
{
    Camera3D cam = G.cam;
    G.cam.position = G.cam.target = (Vector3){ 0, 3, CITY_Z };
    LoadsDrawn();
    DrawVillage();
    rlDrawRenderBatchActive();
    G.cam = cam;
    return LoadsDrawn();
}

static void TestHide(void)
{
    SetParty(true);
    GameInit();
    int folk = 0;
    for (int i = 0; i < G.villagerCount; i++) folk += G.villagers[i].kind == NPC_CIVILIAN;
    Check(folk >= 36, "a party's city is crowded: %d townsfolk", folk);
    G.role = NET_HOST;
    G.self = G.actor = 0;
    for (int s = 1; s <= 2; s++) {
        G.peers[s] = (Peer){ .active = true, .net = s, .health = HEALTH_MAX, .flags = PF_GROUND | PF_READY | ((PG_LAVA + 1) << PF_VOTE_SHIFT) };
        snprintf(G.peers[s].name, NAME_LEN, s == 1 ? "Seeker" : "Hider");
    }
    SetPartyVote(PG_LAVA);
    if (!MatchReady()) ToggleReady();
    for (int t = 0; t < 400 && PartyGame() != PG_HIDE; t++) {
        SyncSelf();
        if (PartyPhase() == PP_GAME) PartySkipTo(239.9f);
        PartyUpdate(0.5f);
    }
    Check(PartyGame() == PG_HIDE, "hide and seek comes round");
    PartySeekerForTest(1);
    G.peers[2].pos = CitySpawn(2);
    G.player.pos = CitySpawn(0);
    G.equip = EQ_MELEE;
    SyncSelf();
    PartyUpdate(0.1f);
    Look look = PlayerLook(0, 0, ARMOR_BRONZE);
    Check(PartySeeker() == 1 && PartyHider(0) && PartyHider(2) && !PartyHider(1), "one seeker, the others hiders");
    Check(UseArmor() == ARMOR_NONE && G.equip == EQ_NONE && PartyDisguise(0, &look) && !PartyDisguise(1, &look), "a hider wears no armor, carries nothing and looks like the townsfolk");
    Check(PartyMayHurt(1, 0) && !PartyMayHurt(0, 1) && !PartyMayHurt(2, 0), "only the seeker can hurt, and only hiders");
    Check(LoadsInCity() == 0, "no one carries a load on the head, townsfolk included: it would set them apart from the hiders");
    {
        // Played by day: the clock stands still at mid-morning, and no one is indoors.
        G.hour = 23.0f;
        ServerTick(0.05f);
        int in = 0;
        for (int i = 0; i < G.villagerCount; i++) in += G.villagers[i].indoors;
        Check(G.hour == 10.0f && in == 0, "hide and seek has no night: the clock stands at %.0f h and all the townsfolk are in the streets", G.hour);
    }
    for (int t = 0; t < 610; t++) {
        SyncSelf();
        PartyUpdate(0.1f);
    }
    Check(PartyRound(0) == 2 && PartyRound(2) == 2, "a point for every half minute hidden (%d, %d)", PartyRound(0), PartyRound(2));
    G.player.pos = (Vector3){ 0, 0, CITY_Z + CITY_B + 40.0f };
    G.player.pos.y = TerrainHeight(G.player.pos.x, G.player.pos.z);
    SyncSelf();
    float h0 = G.health;
    for (int t = 0; t < 11; t++) PartyUpdate(0.1f);
    Check(h0 - G.health > 2.0f && h0 - G.health < 6.0f, "out of the city a hider wastes away (%.1f)", h0 - G.health);
    G.player.pos = CitySpawn(0);
    G.health = HEALTH_MAX;
    SyncSelf();
    for (int k = 0; k < 4; k++) PartyNpcKill(1);
    Check(PartyGame() == PG_HIDE, "four townsfolk brought down: the seeker plays on");
    int seeker = PartyRound(1);
    PartyDeath(2, 1);
    Check(PartyRound(1) == seeker + 6 && !PartyHider(2) && PartyMayHurt(1, 0), "a hider found: +6 for the seeker");
    PartyFall("Found.");
    for (int t = 0; t < 53; t++) {
        SyncSelf();
        PartyUpdate(0.1f);
    }
    Check(PartyPhase() != PP_GAME, "every hider found: the game is over");
    SetParty(false);
    GameInit();
}

// Levels and experience: level L takes 100 x L to the next, up to 100; what each kill is worth.
static void TestLevels(void)
{
    Check(LevelStart(1) == 0 && LevelStart(2) == 100 && LevelStart(3) == 300 && LevelStart(100) == 495000, "levels begin at 0, 100, 300 ... 495000 experience");
    Check(LevelOf(0) == 1 && LevelOf(99) == 1 && LevelOf(100) == 2 && LevelOf(299) == 2 && LevelOf(300) == 3 && LevelOf(2000000000L) == 100,
          "level 1 up to 99, 2 from 100, 3 from 300, and 100 at the top");
    Check(strcmp(LevelText(340), "Level 3 (40/300)") == 0 && strcmp(LevelText(600000), "Level 100") == 0, "the level in a line: \"%s\"", LevelText(340));
    Check(KillXp(ROLE_GUARD) == 3 && KillXp(ROLE_RAIDER) == 3 && KillXp(ROLE_BARBARIAN) == 3 && KillXp(ROLE_BANDIT) == 3 && KillXp(ROLE_CIVILIAN) == 1 && KillXp(ROLE_MERCHANT) == 1,
          "a fighter is worth 3 experience, anyone else 1");

    // Alone, a guard brought down gives 3 experience at once, shown over the crosshair; a level reached is news.
    G.role = NET_SOLO;
    G.self = G.actor = 0;
    CollectFighters();
    int guard = -1;
    for (int i = 0; i < FighterCount() && guard < 0; i++) {
        Vector3 pos;
        float hp, maxHp;
        const char *name;
        bool hostile, dead;
        if (FighterInfo(i, &pos, &hp, &maxHp, &name, &hostile, &dead) && !dead && strstr(name, "guard")) guard = i;
    }
    long xp = AccountXp();
    G.xpGain = 0;
    G.xpGainT = 0;
    if (guard >= 0) DamagePerson(guard, 10000.0f);
    Check(guard >= 0 && AccountXp() == xp + XP_FIGHTER && G.xpGain == XP_FIGHTER && G.xpGainT > 0, "a guard brought down: +%d experience, shown at once", (int)(AccountXp() - xp));
    AwardXp(0, (int)(LevelStart(LevelOf(AccountXp()) + 1) - AccountXp()), 0, 0);
    Check(strstr(G.msg, "Level up") != NULL, "a level reached is news: \"%s\"", G.msg);
    GameInit();
}

// SHA-256 for the work a new account costs, checked against known hashes and against server.py's own.
static void TestSha256(void)
{
    unsigned char h[32];
    char hex[65];
    const char *abc = "abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq";
    static char many[1000];
    memset(many, 'a', sizeof(many));
    const struct { const char *in; int len; const char *want; } cases[] = {
        { "abc", 3, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" },
        { abc, (int)strlen(abc), "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1" },
        { many, 1000, "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3" },
    };
    for (int c = 0; c < 3; c++) {
        Sha256(cases[c].in, cases[c].len, h);
        for (int i = 0; i < 32; i++) snprintf(hex + 2 * i, 3, "%02x", h[i]);
        Check(strcmp(hex, cases[c].want) == 0, "SHA-256 of a %d-byte text: %s", cases[c].len, hex);
    }
    unsigned char challenge[16];
    for (int i = 0; i < 16; i++) challenge[i] = (unsigned char)i;
    // Python's hashlib found 4758 the first number to give 12 zero bits for this challenge and "Ann".
    int first = -1;
    for (unsigned n = 0; n < 100000 && first < 0; n++)
        if (WorkDone(challenge, "Ann", n, 12)) first = (int)n;
    Check(first == 4758 && WorkDone(challenge, "Ann", 4758, 12) && !WorkDone(challenge, "Bob", 4758, 12), "the work for a new account agrees with server.py's (%d)", first);
}

// Smoke, dust, birds and fireflies are only to look at: none of them draws on the game's random numbers,
// so every machine's world and simulation stay the same. Every fire sends smoke up, and some of the
// townsfolk carry a jar or a basket on the head (but no one does in hide and seek: see TestHide).
static void TestLife(void)
{
    const Vector3 *fires;
    int n = FireSpots(&fires), kiln = 0, smelter = 0;
    for (int k = 0; k < n; k++) {
        kiln += XZDist(fires[k], G.stations[STN_KILN]) < 2.5f;
        smelter += XZDist(fires[k], G.stations[STN_SMELTER]) < 1.0f;
    }
    Check(n >= 12 && n < 48 && kiln == 1 && smelter == 1, "%d fires send smoke up, the kiln's and the smelter's among them (room for 48)", n);

    Player keep = G.player;
    Vector3 door = G.houses[0].door;
    G.player.pos = (Vector3){ door.x, TerrainHeight(door.x, door.z), door.z };
    G.player.running = G.player.moving = G.player.grounded = true;
    SetRandomSeed(77);
    int expect = GetRandomValue(0, 1 << 30);
    SetRandomSeed(77);
    int before = DustInAir();
    for (int k = 0; k < 20; k++) UpdateLife(0.05f);
    int raised = DustInAir() - before;
    Check(raised >= 3 && GetRandomValue(0, 1 << 30) == expect, "running down a street raises dust (%d puffs) without touching the game's random numbers", raised);
    G.player = keep;

    int loads = LoadsInCity();
    Check(loads >= 3, "some of the townsfolk carry a jar or a basket on the head (%d)", loads);
}

// The farmer sells a hen only to a coop with water and seeds in its trough, and says which is missing; a
// coop that stood dry and empty does not kill the next hen (dry days count only while hens live there).
static void TestHens(void)
{
    G.role = NET_SOLO;
    GameInit();
    const Trader *f = &G.traders[TR_FARMER];
    const Offer *hen = NULL;
    for (int i = 0; i < f->offerCount && !hen; i++)
        if (f->offers[i].kind == OUT_HEN) hen = &f->offers[i];
    if (!hen) {
        Check(false, "the farmer sells hens");
        return;
    }
    BagAdd(hen->in1, hen->n1);
    const char *why;
    G.coopFeed = 0;
    bool seeds = !OfferCheck(hen, &why) && strstr(why, "seeds") != NULL;
    G.coopFeed = 2;
    G.coopWater = 0;
    bool water = !OfferCheck(hen, &why) && strstr(why, "water") != NULL;
    Check(seeds && water && G.henCount == 0, "no hen for a coop without seeds or water: \"%s\"", why);

    for (int t = 0; t < 240; t++) FarmHours(1.0f);
    Check(G.coopDry == 0.0f, "ten days dry with no hens count for nothing (dry %.1f days)", G.coopDry);
    G.coopWater = WATER_DAYS;
    bool sold = OfferApply(hen);
    for (int t = 0; t < 24; t++) FarmHours(1.0f);
    Check(sold && G.henCount == 1, "filled, the coop takes a hen and it lives (%d hens)", G.henCount);

    G.coopWater = 0;
    for (int t = 0; t < 5 * 24; t++) FarmHours(1.0f);
    int after5 = G.henCount;
    for (int t = 0; t < 36; t++) FarmHours(1.0f);
    Check(after5 == 1 && G.henCount == 0, "a hen still dies after six days without water (alive at five days: %d)", after5);
    GameInit();
}

// Held, E keeps at work that is done over and over (here the quern), and only at such work; "Store all" empties
// the baskets into the jars as far as they have room. The animals' strides and grazing heads are only drawn:
// drawing them leaves the game's random numbers and the animals themselves alone.
static void TestEase(void)
{
    G.role = NET_SOLO;
    GameInit();
    SetPanel(PANEL_NONE);
    while (BagCount(IT_WHEAT) > 0) BagRemove(IT_WHEAT, BagCount(IT_WHEAT));
    BagAdd(IT_WHEAT, 12);
    int flour0 = BagCount(IT_FLOUR), wheat0 = BagCount(IT_WHEAT);
    G.target = (Target){ TGT_STATION, STN_QUERN };
    G.okE = true;
    for (int t = 0; t < 4; t++) HoldUse(true, 0.1f);
    int early = BagCount(IT_FLOUR) - flour0;
    for (int t = 0; t < 8; t++) HoldUse(true, 0.1f);
    int ground = BagCount(IT_FLOUR) - flour0, used = wheat0 - BagCount(IT_WHEAT);
    Check(early == 0 && ground > 0 && used == 6,   // two wheat a grind, at 0.5, 0.8 and 1.1 s
          "E held at the quern: nothing for half a second, then it goes on grinding (%d wheat ground in 1.2 s)", used);
    HoldUse(false, 0.1f);
    G.target = (Target){ TGT_STATION, STN_STORAGE };
    for (int t = 0; t < 12; t++) HoldUse(true, 0.1f);
    Check(G.panel == PANEL_NONE && !RepeatsWork(), "held at the storeroom door (or a bed, a trader) it does nothing");
    HoldUse(false, 0.1f);
    G.target = (Target){ TGT_NONE, 0 };

    int carried = 0, left = -1;
    for (int i = 0; i < G.bagSlots; i++) carried += G.bag[i].item != IT_NONE;
    int stored = SlotsCount(G.store, STORE_SLOTS, IT_FLOUR), flour = BagCount(IT_FLOUR);
    int emptied = StoreAll(&left);
    Check(carried > 0 && emptied == carried && left == 0 && BagCount(IT_FLOUR) == 0 && SlotsCount(G.store, STORE_SLOTS, IT_FLOUR) == stored + flour,
          "Store all: %d baskets emptied into the jars", emptied);
    for (int i = 0; i < STORE_SLOTS; i++) G.store[i] = (Slot){ IT_REEDS, 1 };
    BagAdd(IT_WOOD, 3);
    emptied = StoreAll(&left);
    Check(emptied == 0 && left == 1 && BagCount(IT_WOOD) == 3, "with the jars full, what does not fit stays in the baskets");

    // Every animal drawn, calm and running: nothing of the game changes.
    Camera3D cam = G.cam;
    G.cam.position = G.cam.target = G.animals[0].pos;
    Vector3 at = G.animals[0].pos;
    float heading = G.animals[0].heading;
    for (int i = 0; i < G.animalCount; i++)
        if (i % 3 == 0) G.animals[i].speed = 7.0f;
    SetRandomSeed(91);
    int expect = GetRandomValue(0, 1 << 30);
    SetRandomSeed(91);
    for (int f = 0; f < 5; f++) {
        DrawWildlife();
        DrawVillage();
        DrawCaravans();
        rlDrawRenderBatchActive();
    }
    Check(GetRandomValue(0, 1 << 30) == expect && Vector3Equals(G.animals[0].pos, at) && G.animals[0].heading == heading,
          "the animals' strides and grazing are only drawn: the game's random numbers and the animals stay as they were");
    G.cam = cam;
    GameInit();
}

// Night in the city: the torch in your hand is the first of the lights sent to be drawn, whatever the guards
// carry; most of the townsfolk go indoors where no one sees them go, and are out again by day; the first-day
// guide goes on as its steps are done.
static void TestNight(void)
{
    G.role = NET_SOLO;
    GameInit();
    SetPanel(PANEL_NONE);
    int walkers = 0, home = 0, seen = 0;
    for (int i = 0; i < G.villagerCount; i++) walkers += G.villagers[i].kind == NPC_CIVILIAN && G.villagers[i].from >= 0;

    G.hour = 22.5f;
    PlaceAt(0, 30, 0);
    SyncSelf();
    G.torchHeld = true;
    UpdateSky();
    UpdateLights();
    Vector3 hand = G.player.pos;
    Check(TorchBurning() && G.dynCount > 4 && XZDist(G.dynLights[0], hand) < 1.0f,
          "at night your own torch is the first of %d hand lights (the guards' used to crowd it out)", G.dynCount);

    for (int t = 0; t < 40; t++) UpdateVillage(0.05f);
    for (int i = 0; i < G.villagerCount; i++) {
        const Villager *v = &G.villagers[i];
        if (v->kind != NPC_CIVILIAN || v->from < 0) continue;
        home += v->indoors;
        Villager out = *v;
        out.indoors = false;
        seen += v->indoors && XZDist(VillagerLanePos(&out), G.player.pos) < 28.0f;
    }
    Check(home >= walkers / 3 && home < walkers && seen == 0, "late at night %d of the %d townsfolk in the streets have gone indoors, none of them where you could see it", home, walkers);
    bool inside = true;
    for (int i = 0; i < G.villagerCount; i++)
        if (G.villagers[i].indoors) inside &= SolidAt(VillagerPos(&G.villagers[i]).x, VillagerPos(&G.villagers[i]).z, 0.1f);
    Check(inside, "indoors is inside a house's walls");
    G.hour = 9.0f;
    PlaceAt(300, 300, 0);
    SyncSelf();
    for (int t = 0; t < 40; t++) UpdateVillage(0.05f);
    home = 0;
    for (int i = 0; i < G.villagerCount; i++) home += G.villagers[i].indoors;
    Check(home == 0, "by day they are all out again (%d still in)", home);
    G.torchHeld = false;

    // The guide: alone, step by step as the world shows each done.
    GuideSetStep(0);
    const char *first = GuideLine();
    SetPanel(PANEL_STORAGE);
    GuideUpdate();
    SetPanel(PANEL_NONE);
    bool second = GuideStepNow() == 1;
    BagAdd(IT_BUCKET, 1);
    BagAdd(IT_SEEDS, 2);
    GuideUpdate();
    BagAdd(IT_WATER, 1);
    GuideUpdate();
    Check(first && strstr(first, "storage jars") && second && GuideStepNow() == 3, "the first-day guide moves on as each step is done (now at step %d)", GuideStepNow() + 1);
    G.role = NET_HOST;
    Check(GuideLine() == NULL, "playing with others there is no guide");
    G.role = NET_SOLO;
    GuideSetStep(-1);
    GameInit();
}

// A server's game keeps slot 0 for itself: its first player gets the first house and color.
static void TestSeats(void)
{
    G.role = NET_CLIENT;
    Check(Seat(1) == 0 && Seat(2) == 1 && Seat(20) == 19 && HouseOf(1) == 0 && HouseOf(7) == 0 && PlayerColor(1).b == PlayerColor(0).b,
          "on a server, slot 1 is the first seat (the blue house), slot 2 the second");
    G.role = NET_SOLO;
    Check(Seat(0) == 0 && HouseOf(0) == 0, "alone, the player is in the first seat");
}

// Six players, six houses; in PvP the start is anywhere in the city and the ziggurat is unguarded.
static void TestSixPlayers(void)
{
    Check(PlayerLimit() == 6 && MAX_HOUSES == 6, "six players outside a battle royale, six houses");
    int sound = 0;
    bool distinct = true;
    for (int h = 0; h < MAX_HOUSES; h++) {
        const House *hs = &G.houses[h];
        sound += InsideWalls(hs->center.x, hs->center.z, 4.0f) && !SolidAt(hs->door.x, hs->door.z, 0.4f);
        for (int o = 0; o < h; o++)
            distinct &= XZDist(hs->center, G.houses[o].center) > 9.0f && (PlayerColor(h).r != PlayerColor(o).r || PlayerColor(h).g != PlayerColor(o).g || PlayerColor(h).b != PlayerColor(o).b);
    }
    Check(sound == MAX_HOUSES && distinct, "all six houses stand inside the walls with a clear doorstep, apart, each in its own color (%d of 6)", sound);
    const House *six = &G.houses[5];
    Check(XZDist(six->stations[STN_BED], six->center) < 6.0f && XZDist(six->stations[STN_STORAGE], six->center) < 6.0f, "the sixth house has its bed and storeroom");

    // Spawns: always inside the walls on open ground, spread out, and away from other players.
    G.role = NET_HOST;
    G.peers[1] = (Peer){ .active = true, .net = 1, .health = HEALTH_MAX, .flags = PF_GROUND };
    G.peers[1].pos = (Vector3){ 0, 0, 20 };
    int good = 0;
    float nearest = 1e9f, minX = 1e9f, maxX = -1e9f;
    for (int k = 0; k < 40; k++) {
        Vector3 at = CitySpawn(0);
        good += InsideWalls(at.x, at.z, 8.0f) && !SolidAt(at.x, at.z, 1.0f) && !InWater(at.x, at.z);
        nearest = fminf(nearest, XZDist(at, G.peers[1].pos));
        minX = fminf(minX, at.x);
        maxX = fmaxf(maxX, at.x);
    }
    Check(good == 40, "every spawn is inside the walls on open ground (%d of 40)", good);
    Check(nearest > 25.0f, "spawns keep away from other players (nearest %.0f m)", nearest);
    Check(maxX - minX > 60.0f, "spawns are spread over the city (x from %.0f to %.0f)", minX, maxX);
    G.peers[1] = (Peer){ 0 };
    G.role = NET_SOLO;

    // The guards on the ziggurat's stairs and terrace go in PvP; the others stay.
    Villager saved[MAX_VILLAGERS];
    int savedCount = G.villagerCount, up = 0, guards = 0;
    memcpy(saved, G.villagers, sizeof(saved));
    for (int i = 0; i < G.villagerCount; i++) {
        up += G.villagers[i].kind == NPC_GUARD && G.villagers[i].a.y >= 5.0f && !G.villagers[i].crouch && !G.villagers[i].perch;
        guards += G.villagers[i].kind == NPC_GUARD;
    }
    RemoveZigguratGuards();
    int upAfter = 0, guardsAfter = 0;
    for (int i = 0; i < G.villagerCount; i++) {
        upAfter += G.villagers[i].kind == NPC_GUARD && G.villagers[i].a.y >= 5.0f && !G.villagers[i].crouch && !G.villagers[i].perch;
        guardsAfter += G.villagers[i].kind == NPC_GUARD;
    }
    Check(up >= 3 && upAfter == 0 && guardsAfter == guards - up && G.villagerCount == savedCount - up,
          "%d guards of the ziggurat are gone, the other %d stay (%d people left of %d)", up, guardsAfter, G.villagerCount, savedCount);
    bool open = true;
    for (int i = 0; i < G.villagerCount; i++) open &= !G.villagers[i].templePost;
    Check(open, "no one stands at the temple gate to ask for an offering");
    memcpy(G.villagers, saved, sizeof(saved));
    G.villagerCount = savedCount;

    // Brought down in a PvP game: they come to somewhere in the city, not at home.
    G.pvp = true;
    G.role = NET_SOLO;
    G.sleeping = false;
    PlaceAt(0, -200, 0);
    Vector3 bed = G.stations[STN_BED];
    G.health = 1;
    HurtPlayer(50, BY_WOLF);
    Check(XZDist(G.player.pos, bed) > 4.0f && InsideWalls(G.player.pos.x, G.player.pos.z, 8.0f) && strstr(G.msg, "somewhere else in the city") != NULL,
          "brought down in PvP: comes to elsewhere in the city (%.0f, %.0f): \"%s\"", G.player.pos.x, G.player.pos.z, G.msg);
    G.sleeping = false;
    G.sleepT = 0;
    G.health = HEALTH_MAX;
    G.pvp = true;
    RespawnPeople();
}

static void RunTests(void)
{
    TestMusic();
    TestHerds();
    TestBoar();
    TestArrows();
    TestMace();
    TestSwingContact();
    TestGateGuards();
    TestLooks();
    TestWading();
    TestSnake();
    TestHerbs();
    TestTrade();
    TestPrompts();
    TestPeople();
    TestStreets();
    TestAim();
    TestLaw();
    TestGuardRound();
    TestWolfWays();
    TestBandits();
    TestTempleLife();
    TestWilds();
    TestPartridges();
    TestFaster();
    TestAlehouse();
    TestBoards();
    TestPets();
    TestDockFisher();
    TestPaths();
    TestDawn();
    TestChat();
    TestTorch();
    TestDeathLosses();
    TestCanals();
    TestArchers();
    TestFishers();
    TestSave();
    TestHostWorld();
    TestPvp();
    TestLivestock();
    TestGateTowers();
    TestPlayerMarks();
    TestHitLights();
    TestSixPlayers();
    TestRoyale();
    TestParty();
    TestHide();
    TestLife();
    TestHens();
    TestEase();
    TestNight();
    TestLevels();
    TestSha256();
    TestSeats();
    printf("%d passed, %d failed\n", passes, fails);
}
