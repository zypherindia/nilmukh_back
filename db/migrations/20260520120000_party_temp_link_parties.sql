-- migrate:up

create table party_temp_link_parties (
    party_temp_link_id uuid not null,
    party_id uuid not null,
    constraint fk_party_temp_link_parties_party_temp_link_id foreign key (party_temp_link_id) references party_temp_link(id),
    constraint fk_party_temp_link_parties_party_id foreign key (party_id) references parties(id),
    constraint pk_party_temp_link_parties primary key (party_temp_link_id, party_id)
);

insert into party_temp_link_parties (party_temp_link_id, party_id)
select id, party_id from party_temp_link
on conflict do nothing;

-- migrate:down

drop table if exists party_temp_link_parties;
